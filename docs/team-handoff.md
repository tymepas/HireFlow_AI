# Team handoff

Status on 2 January 2027. The deadline is 3 January, 11:59 PM IST.

## Merge sequence

**Order: #1, #3, #4, #5, #6, then #2.** #3 to #6 each contain the one before. #2 comes last so that Abhijit resolves its five conflicts once, and so that a late #2 does not hold up a working product on `main`.

The rules on `main`, for everyone and without exceptions: a pull request, one approval from the other developer, a passing `verify` check, resolved conversations and an up-to-date branch. Only merge commits are allowed.

**A new commit cancels an approval.** Update the branch first, and ask for the approval after that.

| Step | Who | What |
| --- | --- | --- |
| 1 | Abhijit | Review and approve [#1](https://github.com/tymepas/HireFlow_AI/pull/1). It is up to date already |
| 2 | Garvit | `gh pr merge 1 --merge` |
| 3 | Garvit | Update [#3](https://github.com/tymepas/HireFlow_AI/pull/3) with the commands below |
| 4 | Abhijit, then Garvit | Approve #3. Merge it with `gh pr merge 3 --merge` |
| 5 | Both | The same for [#4](https://github.com/tymepas/HireFlow_AI/pull/4), from `feature/garvit-candidate-queries` |
| 6 | Both | The same for [#5](https://github.com/tymepas/HireFlow_AI/pull/5), from `feature/garvit-interview-studio` |
| 7 | Both | The same for [#6](https://github.com/tymepas/HireFlow_AI/pull/6), the release hardening, from `feature/garvit-release-hardening`. **It has a migration** |
| 8 | Garvit | Run the [acceptance test](acceptance-test.md) on `main`. Abhijit can [deploy it](deployment.md) from here on |
| 9 | Abhijit | Merge `main` into [#2](https://github.com/tymepas/HireFlow_AI/pull/2), resolve the [conflicts](#conflicts) and [connect the shell](#connecting-the-shell-to-sign-in-in-2). Run `npm run test:e2e` and `npm run test:e2e:auth`, because CI does not |
| 10 | Garvit, then Abhijit | Approve #2, then merge it with a merge commit |

To update #3 after #1 is merged. Change the base first, because the push is what starts CI:

```powershell
gh pr edit 3 --base main
```

```powershell
git switch feature/garvit-resume-evidence
```

```powershell
git pull --ff-only
```

```powershell
git fetch origin
```

```powershell
git merge origin/main
```

```powershell
git push
```

```powershell
gh pr checks 3 --watch
```

```powershell
gh pr ready 3
```

There should be no conflicts, because `main` then holds only what the branch already contains. If there is one, stop and find out why.

- Never squash, rebase or force-push these branches. The later ones would conflict.
- Keep every branch until all six are merged. Deleting a parent early can close the pull request that targets it.
- If `main` moves while a pull request waits, update it and ask for the approval again.

**If there is time for only one review:** #6 contains all of #1, #3, #4 and #5. Change its base to `main`, mark it ready, and get one approval for everything. The history stays the same, but it is one very large review. Close #3, #4 and #5 afterwards with a note if GitHub leaves them open.

## Answers to the questions on #2

1. **Merging #1 first works.**
2. **Signed-out visitors go straight to `/sign-in`.** There is no public landing page. Signed-in users land on `/dashboard`.
3. **Yes, use `RequireAuth` in the `(app)` layout.** It controls what is shown. The API checks the token and workspace on every request as well.

## Conflicts

The first three were resolved in a temporary merge, and the browser tests passed inside the shell. The last row was added with #5 and has not been tried yet.

| File | Between | Resolution |
| --- | --- | --- |
| `app/layout.tsx` | #1 and #2 | Keep the fonts and metadata from #2, and wrap `children` in `<AuthProvider>` |
| `app/page.tsx` | #1 and #2 | Keep the deletion from #2. Redirect `/` to `/dashboard` |
| `app/(app)/candidates/page.tsx` | #3 and #2 | Keep the version from #3. It replaces the placeholder |
| `app/(app)/interviews/page.tsx`, `app/(app)/reports/page.tsx` | Interviews and #2 | Keep the interview branch's versions |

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

## Interviews, reports and audit history

Built by Garvit on `feature/garvit-interview-studio`, on top of #4. Pages: `/interviews`, `/interviews/:sessionId`, `/reports` (audit history) and `/reports/:reportId`.

**What Abhijit's work needs to keep for them to work:**

- **Save requirements with the rules in [job-requirements-contract.md](job-requirements-contract.md).** Interviews only need a `READY` job with requirements. They work with jobs created in the app or by `npm run demo:job`.
- **Keep requirement IDs.** Questions, evidence and saved reports point to them. Labels can change.
- **The shell:** keep the `/interviews` and `/reports` links as they are in #2. The new pages replace the two placeholders.
- **The dashboard** can use `GET /interviews`, `GET /evidence-proposals?reviewStatus=proposed` and `GET /audit-events`. All three are ready, so please do not add new endpoints for them.

**Contract changes,** all on interview and report endpoints. None touches jobs, the JD Analyzer or the database:

| Contract | Change |
| --- | --- |
| `listInterviews` | New: `GET /interviews` |
| `InterviewDetail` | Adds `candidateName`, `jobTitle` and `reports` |
| `QuestionList` | Adds `discarded` |
| `proposeEvidenceFromNotes` | Also returns `discarded` |
| `createInterview`, `generateQuestions`, `proposeEvidenceFromNotes` | Can return `CONFLICT` |
| `createReport` | No AI errors, because code writes the report |

There is no migration. **Please say so before changing** `packages/shared/src/schemas/job.ts`, the Prisma schema or `apps/api/src/routes/index.ts` in a way that removes or renames something. Adding to them is fine.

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

#4 also changes `CandidateQueryResponse`: it adds `outcome`, `suggestedQuestions` and `interpretedBy`, and each match now has `findings` with a `basis`. Nothing else used this contract. It needs no migration either.

## Still to build

Ownership was confirmed on 2 January 2027. See [delivery-readiness.md](delivery-readiness.md) for what the demo needs.

| What | Owner |
| --- | --- |
| Job creation, JD Analyzer and the jobs screen | Abhijit |
| Requirement approval screen | Abhijit |
| Recruiter dashboard | Abhijit |
| Shell connected to sign-in | Abhijit |
| Live AI evaluation | Garvit |
| Hosting, a production Supabase project and a production Anthropic key | Shared |
