# Team handoff

Status on 2 January 2027. The deadline is 3 January, 11:59 PM IST.

## Merge sequence

**#1, #3, #4 and #5 are in `main`. #6 is next, and #2 comes last,** so that Abhijit resolves its conflicts once.

The rules on `main`, for everyone and without exceptions: a pull request, one approval from the other developer, a passing `verify` check, resolved conversations and an up-to-date branch. Only merge commits are allowed.

**A new commit cancels an approval.** Update the branch first, and ask for the approval after that.

| Step | Who | What |
| --- | --- | --- |
| 1 | Abhijit, then Garvit | Approve [#6](https://github.com/tymepas/HireFlow_AI/pull/6), the release hardening. Merge it with `gh pr merge 6 --merge`. **It has a migration,** which is already applied to `hireflow-dev` |
| 2 | Garvit | Run the [acceptance test](acceptance-test.md) on `main`. Abhijit can [deploy it](deployment.md) from here on |
| 3 | Abhijit | [Update #2](#updating-2) |
| 4 | Garvit, then Abhijit | Approve #2, then merge it with a merge commit |

- Never squash, rebase or force-push these branches. The later ones would conflict.
- Keep every branch until both are merged.
- If `main` moves while a pull request waits, update it and ask for the approval again.

## Answers to the questions on #2

1. **Merging #1 first works.**
2. **Signed-out visitors go straight to `/sign-in`.** There is no public landing page. Signed-in users land on `/dashboard`.
3. **Yes, use `RequireAuth` in the `(app)` layout.** It controls what is shown. The API checks the token and workspace on every request as well.

## Updating #2

Wait until #6 is merged. These steps were tried on 2 January in a separate clone, with #2 at `6d7ef7d` and #6 including `main`. The web typecheck, lint, unit tests, build, 33 signed-in browser tests and 3 smoke tests passed. The branch itself was not changed.

```powershell
git switch feature/abhijit-job-interview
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

There are four conflicts:

| File | Resolution |
| --- | --- |
| `app/(app)/candidates/page.tsx`, `app/(app)/interviews/page.tsx`, `app/(app)/reports/page.tsx` | Keep the versions from `main`. They replace the placeholders |
| `docs/auth.md` | Keep the paragraph about `<RequireWorkspace>` from `main`, and the rest of both sides |

**One more change, which Git does not report:** the shell now checks the session and sets the page margins, so `RequireWorkspace` should no longer do either. Replace `features/auth/require-workspace.tsx` with:

```tsx
import type { ReactNode } from "react";

/** The readable width for pages inside the application shell, which already checks the session. */
export const RequireWorkspace = ({ children }: { children: ReactNode }) => (
  <div className="w-full max-w-5xl space-y-6">{children}</div>
);
```

Then:

1. Run `npm ci` and `npm run prepare:packages`. Without the second, the Prisma client and the shared package are out of date.
2. Add `NODE_ENV=development` to `.env`. Without it, nothing connects to `hireflow-dev` unless `DATABASE_CA_CERT` is set.
3. Run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`, then `npm run test:e2e` and `npm run test:e2e:auth`. CI does not run the browser tests.
4. Commit the merge and push it normally.

Until the branch contains `20270102090000_protect_migration_history`, `prisma migrate` reports that the database has a migration it cannot find. **Do not accept a reset.**

## Jobs and the JD Analyzer

`GET /jobs` and `GET /jobs/:jobId` are implemented in #3, because the candidate screens need them. **Please do not write them again:** extend `job.service.ts` and `job.repository.ts`. `POST /jobs` is not part of #3: Abhijit's job management work (`feature/abhijit-job-management`) adds it to the same two files. Analyzing jobs is still Abhijit's.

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
| JD Analyzer | Abhijit |
| Requirement approval screen | Abhijit |
| Recruiter dashboard | Abhijit |
| Live AI evaluation | Garvit |
| Hosting, a production Supabase project and a production Anthropic key | Shared |
