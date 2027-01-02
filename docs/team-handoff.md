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
| 6 | Garvit | Merge candidate pool questions, which build on #3 |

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

## Interview Intelligence

- **Input:** read the approved ledger with `getLedger` in `evidence-mapping.service.ts`. Ask about items that are `missing`, `unclear` or `partial`, or that have `hasConflict`. Do not use waiting suggestions: nobody has accepted them.
- **Output:** every question names a `requirementId`. Discard one whose ID is not in the job. A follow-up also needs the `triggerNoteId` of the note that prompted it, which the database checks.
- **Notes cannot be edited,** because evidence quotes them. Save a correction as a new note.
- **Notes to evidence is shared work.** `evidenceMappingAgent` accepts `notes`, and `verifySuggestions` checks quotes against them. Save the result as proposals with the origin `INTERVIEW_UPDATE`. Never write to the ledger directly: the database refuses it.
- **Treat notes as untrusted text,** with `wrapUntrusted`.

## Reports and audit history

- **Use approved evidence only.** Copy each item's state, summary, conflict and sources from the ledger, and store its `version` as `ledgerVersion`.
- **Say what is still open.** Put missing, unclear and conflicting items in `openQuestions`, and mention waiting suggestions as a count.
- **No scores, ranks or recommendations.** The report schema rejects them. `refusalFor` in `queries/guard.ts` can check generated text as well.
- **Audit events** hold no names or quotes, and may point to deleted records. Show their `summary`, and expect some links to lead nowhere.

## Candidate pool questions

Nothing is needed to connect them. Once jobs, interview evidence or new requirements are saved as described here, questions find them. The page is `/candidates/ask`, linked from the candidates page, so the navigation does not change.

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

The candidate questions branch also changes `CandidateQueryResponse`: it adds `outcome`, `suggestedQuestions` and `interpretedBy`, and each match now has `findings` with a `basis`. Nothing else used this contract. It needs no migration either.

## Still to build

| What | Owner |
| --- | --- |
| Job creation, JD Analyzer and the jobs screen | Abhijit |
| Interview questions, notes and follow-ups | Abhijit |
| Suggested evidence from interview notes | Shared. The agent and checks already accept notes |
| Evaluation reports and the audit history screen | Abhijit |
| Live AI evaluation | Garvit |
| Hosting, a production Supabase project and a production Anthropic key | Shared |
