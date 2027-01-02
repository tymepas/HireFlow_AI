# Team handoff

Status on 2 January 2027. The deadline is 3 January, 11:59 PM IST.

## Merge sequence

`main` needs a pull request, one approval from the other developer, a passing `verify` check, resolved conversations and an up-to-date branch. Only merge commits are allowed. A new commit cancels an approval.

| Step | Who | What |
| --- | --- | --- |
| 1 | Abhijit | Review and approve [#1](https://github.com/tymepas/HireFlow_AI/pull/1), sign-in. Garvit merges it |
| 2 | Garvit | Change the base of [#3](https://github.com/tymepas/HireFlow_AI/pull/3) to `main`. Merge `main` into the branch if GitHub asks for it, and mark it ready |
| 3 | Abhijit | Merge `main` into [#2](https://github.com/tymepas/HireFlow_AI/pull/2), resolve the two conflicts and connect the shell to sign-in |
| 4 | Each other | Review the other's pull request. Whichever is approved first merges first |
| 5 | The second one | Merge `main` into the branch again, resolve the candidates page and get a fresh approval |

Do not delete the branch of #1 before the base of #3 has been changed. Do not rebase or force-push any of these branches.

## Answers to the questions on #2

1. **Merging #1 first works.**
2. **Signed-out visitors go straight to `/sign-in`.** There is no public landing page. Signed-in users land on `/dashboard`.
3. **Yes, use `RequireAuth` in the `(app)` layout.** It controls what is shown. The API checks the token and workspace on every request as well.

## Conflicts

Both were resolved in a temporary merge, and the browser tests passed inside the shell.

| File | Between | Resolution |
| --- | --- | --- |
| `app/layout.tsx` | #1 and #2 | Keep the fonts and metadata from #2, and wrap `children` in `<AuthProvider>` |
| `app/page.tsx` | #1 and #2 | Keep the deletion from #2. Redirect `/` to `/dashboard` |
| `app/(app)/candidates/page.tsx` | #3 and #2 | Keep the version from #3. It replaces the placeholder |

## Connecting the shell to sign-in, in #2

```tsx
"use client";

import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { RequireAuth } from "@/features/auth";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      {({ workspace }) => <AppShell workspaceName={workspace.name}>{children}</AppShell>}
    </RequireAuth>
  );
}
```

- Move the dashboard to `app/(app)/dashboard/page.tsx` and change its navigation link to `/dashboard`.
- Set `AFTER_SIGN_IN` in `app/sign-in/page.tsx` to `/dashboard`.
- The title template adds the site name, so shorten the sign-in title to `Sign in`.
- Put `<SignOutButton />` in the sidebar.
- Browser tests that need a signed-in user belong in `e2e-auth`.

When #3 and the shell are both in `main`, simplify `RequireWorkspace` as described in [lld.md](lld.md#putting-the-candidate-screens-in-the-application-shell).

## Jobs and the JD Analyzer

`GET /jobs` and `GET /jobs/:jobId` are implemented in #3, because the candidate screens need them. **Please do not write them again:** extend `job.service.ts` and `job.repository.ts`. Creating and analyzing jobs is still Abhijit's.

The rules for saved requirements are in [job-requirements-contract.md](job-requirements-contract.md). The three that matter most:

1. A job is `DRAFT` until a recruiter approves its requirements, and then `READY`. Evidence mapping refuses anything else.
2. Never delete or recreate a requirement once a candidate has a ledger for the job. Its evidence and history would be deleted too.
3. Each requirement's `sourceExcerpt` must be found in the job description.

## Changes to the shared contracts in #3

| Contract | Change |
| --- | --- |
| `CandidateProfile` | Adds `summary` and `projects` |
| `CandidateDetail` | Adds `jobs`, the jobs the candidate has a ledger for |
| `MapEvidenceResponse` | Adds `discarded`, the suggestions dropped because of their quotes |
| `ResumeUploadResponse` | More rejection reasons, and `UNREADABLE` is gone |
| `processCandidate` | New endpoint that reads an uploaded resume |
| `SourcePassage.page` | Null unless the source is a PDF |

There is no database migration in #3.

## Still to build

| What | Owner |
| --- | --- |
| Job creation, JD Analyzer and the jobs screen | Abhijit |
| Interview questions, notes and follow-ups | Abhijit |
| Suggested evidence from interview notes | Shared. The agent and checks already accept notes |
| Evaluation reports and the audit history screen | Abhijit |
| Candidate pool queries | Garvit |
| Live AI evaluation | Garvit |
| Hosting, a production Supabase project and a production Anthropic key | Shared |
