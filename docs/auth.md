# Authentication and workspaces

How sign-in works, and how to use it in your own screens and endpoints. To connect a project, see [supabase-setup.md](supabase-setup.md).

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Supabase Auth
  participant A as HireFlow API
  participant D as PostgreSQL
  B->>S: Email and password
  S-->>B: Access token (1 hour) and refresh token
  B->>A: Request with token and x-workspace-id
  A->>S: Public signing keys (cached)
  A->>A: Verify signature, issuer, audience and expiry
  A->>D: Is this user a member of this workspace?
  A->>D: Run the request as the verified user
  A-->>B: Result
```

## In a web screen

Import from `@/features/auth`. Do not read tokens or call Supabase directly.

**Protect a page.** `RequireAuth` handles loading, sign-in, expiry, errors and people without a workspace:

```tsx
"use client";
import { RequireAuth } from "@/features/auth";

export default function DashboardPage() {
  return <RequireAuth>{({ user, workspace }) => <Dashboard workspace={workspace} />}</RequireAuth>;
}
```

It can also go in a layout, around the whole application shell. Server-rendered pages cannot pass it a function, so they use `<RequireWorkspace>` from the same place.

**Call the API.** `api` adds the token and workspace, and validates the response:

```tsx
const { api } = useAuth();
const page = await api(endpoints.listJobs, { query: { limit: 10 } });
```

If the token is refused, `api` renews the session once and retries. If that fails, the user is sent to sign-in and returns to the same page afterwards. Errors are `ApiRequestError` with a `code`.

| Also available | Use |
| --- | --- |
| `<SignOutButton />` | Ends this browser's session |
| `useAuth().signOut()` | The same, for your own button or menu. Resolves to an error message or null |
| `useAuth().state` | `loading`, `not_configured`, `signed_out`, `error` or `signed_in` |
| `AFTER_SIGN_IN` in `app/sign-in/page.tsx` | Where people land after signing in. Change it to the dashboard |

`AuthProvider` is already in the root layout, so keep it there when you build the shell. Without Supabase settings, `RequireAuth` shows a notice. Until the development project exists, build your screens as separate components with fixtures, and wrap them later.

`/account` is a small placeholder. Replace it or move it into the shell.

## In an API endpoint

Mount every endpoint with `mount` in `routes/index.ts`. It applies the access that the contract asks for, then validates the input:

```ts
mount(endpoints.createJob, ({ workspaceId, user, body, requestId }) =>
  createJob(prisma, { workspaceId, createdBy: user.id, ...body, requestId }),
);
```

- `user` and `workspaceId` are already verified. Never read the headers yourself, and never accept a user ID from the request.
- Pass `workspaceId` to every query.
- Each contract's `access` is `public`, `user` or `workspace`. Almost everything is `workspace`.

| Situation | Response |
| --- | --- |
| No token, or one that is expired, forged or from another project | `401 UNAUTHENTICATED` |
| No workspace header | `400 WORKSPACE_REQUIRED` |
| Not a member, or the workspace does not exist | `403 FORBIDDEN` |
| A record in another workspace | `404 NOT_FOUND` |
| Supabase's signing keys cannot be loaded | `503 AUTH_UNAVAILABLE` |
| The server has no Supabase or database settings | `503 NOT_CONFIGURED` |

## Design notes

- **There are no roles.** Every member of a workspace can review evidence.
- **Membership is read on every request,** so removing someone takes effect at once. Signing out does not cancel an access token that was already issued: it lasts until it expires, one hour by default.
- **The database checks reviewers too.** A trigger rejects a review by someone who is not a member, and a proposal cannot be created already approved.
- **Only the first workspace is used,** in alphabetical order. The API already supports several, so a switcher can be added later.
- **The session is in local storage,** as is standard for Supabase browser apps. A script injected into the page could read it, so never render untrusted text as HTML.
- **There is no sign-up, password reset or Google sign-in.** Accounts are created in the dashboard.

## Tests

`npm test` covers tokens, membership and reviews against a local stand-in that signs real ES256 tokens, with real PostgreSQL behaviour. `npm run test:e2e:auth` signs in through a browser. Neither contacts Supabase, so run `npm run supabase:check` and `npm run supabase:verify-review` against the real project as well. See [supabase-setup.md](supabase-setup.md).
