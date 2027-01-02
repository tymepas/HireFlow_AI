# Team handoff

Status on 2 January 2027. The deadline is 3 January, 11:59 PM IST.

## Merge sequence

**#1, #3, #4, #5, #6 and #7 are merged. #2 is the only integration pull request still open.**

`main` is at `839772b34c636f448643e008693eddfdee76a3e4`, the merge of #7. **Use this commit as the security reference:** anything that is merged or deployed must contain it. It has the sign-in and workspace checks (#1), the protected migration history and the required `NODE_ENV` (#6), and the database certificate check that `sslnegotiation` in `DATABASE_URL` can no longer replace (#7).

The rules on `main`, for everyone and without exceptions: a pull request, one approval from the other developer, a passing `verify` check, resolved conversations and an up-to-date branch. Only merge commits are allowed.

**A new commit cancels an approval.** Update the branch first, and ask for the approval after that.

| Step | Who | What |
| --- | --- | --- |
| 1 | Garvit | Run the [acceptance test](acceptance-test.md) on `main`. Abhijit can [deploy it](deployment.md) from here on |
| 2 | Abhijit | [Update #2](#updating-2) |
| 3 | Garvit, then Abhijit | Approve #2, then merge it with a merge commit |

- Never squash, rebase or force-push these branches. Work that is built on them would conflict.
- Keep every branch until #2 is merged.
- If `main` moves while a pull request waits, update it and ask for the approval again.

## Answers to the questions on #2

1. **Merging #1 first works.**
2. **Signed-out visitors go straight to `/sign-in`.** There is no public landing page. Signed-in users land on `/dashboard`.
3. **Yes, use `RequireAuth` in the `(app)` layout.** It controls what is shown. The API checks the token and workspace on every request as well.

## Updating #2

On GitHub, #2 (`feature/abhijit-job-interview`) is still at `6d7ef7d` and conflicts with `main`.

**The update itself is done, on `feature/abhijit-job-management`.** Merge commit `5f479ad` contains both #2 at `6d7ef7d` and `main` at `839772b`. It was not pushed when this was written. The branch of #2 can be fast-forwarded to it, without a force push. That also adds the job management work to #2: `POST /jobs`, the job screens and their tests. The corrected job page texts for analyzed drafts come after `5f479ad`, so include the later commit that has them.

What the update did:

| File | Resolution |
| --- | --- |
| `app/(app)/candidates/page.tsx`, `app/(app)/interviews/page.tsx`, `app/(app)/reports/page.tsx` | The versions from `main`, which replace the placeholders |
| `docs/auth.md` | The paragraph about `<RequireWorkspace>` from `main`, and the rest of both sides |
| `features/auth/require-workspace.tsx` | Simplified, because the shell now checks the session and sets the page margins. See [lld.md](lld.md#pages-in-the-application-shell) |

Before asking for the approval:

1. Run `git fetch origin`. If `main` has moved past `839772b`, merge `origin/main` again.
2. Run `npm ci` and `npm run prepare:packages`. Without the second, the Prisma client and the shared package are out of date.
3. Set `NODE_ENV=development` in `.env`. Without it, nothing connects to `hireflow-dev` unless `DATABASE_CA_CERT` is set.
4. Run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`, then `npm run test:e2e` and `npm run test:e2e:auth`. CI does not run the browser tests.
5. Push normally.

### The shared database

- The first three migrations, including `20270102090000_protect_migration_history` from #6, are already applied to `hireflow-dev`. **Do not apply them again.** #7 adds none.
- On a branch without that migration, `prisma migrate` reports that the database has a migration it cannot find. Merge `main` into the branch. **Do not accept a reset.**
- A new migration needs a timestamp later than `20270103090000`. Apply it to `hireflow-dev` only after both developers agree.
- The fourth migration, `20270103090000_job_audit_actions`, is written and tested locally. **It is not applied to `hireflow-dev` yet.** Until it is, approvals fail there, and a failed analysis stays `ANALYZING` for 12 minutes. See [the migration](job-requirements-contract.md#the-fourth-migration).

## Jobs and the JD Analyzer

`GET /jobs` and `GET /jobs/:jobId` are implemented in #3, because the candidate screens need them. **Please do not write them again:** extend `job.service.ts` and `job.repository.ts`. `POST /jobs` is not part of #3: Abhijit's job management work (`feature/abhijit-job-management`) adds it to the same two files, with the screens to list, create and open jobs. It is not in `main` yet.

**Analyzing jobs is built, and so is approving the result, which waits for the fourth migration.** `POST /jobs/:jobId/analyze` saves requirements that quote the description, with a prompt and a mock that reads the text. See [how the analysis works](job-requirements-contract.md#how-the-analysis-works). It needs no migration. The prompt has not been tried on a live model. Until that migration is applied, an approval fails and changes nothing, so a job created in the app stays `DRAFT`. See [the approval](job-requirements-contract.md#recording-the-approval).

**The job page already follows the approval rule below.** An analyzed job stays `DRAFT`, and the page shows its requirements as "Awaiting approval". It calls requirements approved only when the job is `READY`, and it offers another analysis only until then. It also shows how many requirements were discarded. `e2e-auth/analyze-job-api.spec.ts` tests the analysis against the real API, and the other job page tests simulate its answers.

The rules for saved requirements are in [job-requirements-contract.md](job-requirements-contract.md). The three that matter most:

1. A job is `DRAFT` until a recruiter approves its requirements, and then `READY`. Uploads, evidence mapping and interviews refuse anything else.
2. Never delete or recreate a requirement once a candidate has a ledger for the job. Its evidence and history would be deleted too.
3. Each requirement's `sourceExcerpt` must be found in the job description.

## Interviews, reports and audit history

Built by Garvit on `feature/garvit-interview-studio`, on top of #4. Pages: `/interviews`, `/interviews/:sessionId`, `/reports` (audit history) and `/reports/:reportId`.

**What Abhijit's work needs to keep for them to work:**

- **Save requirements with the rules in [job-requirements-contract.md](job-requirements-contract.md).** Interviews only need a `READY` job with requirements. Until requirements can be approved in the app, only `npm run demo:job` adds one.
- **Keep requirement IDs.** Questions, evidence and saved reports point to them. Labels can change.
- **The shell:** keep the `/interviews` and `/reports` links as they are in #2.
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
| Applying the [fourth migration](job-requirements-contract.md#the-fourth-migration) to `hireflow-dev`. Requirement approval is built and waits for it. **Until then no job made in the app can become `READY`, so none takes resumes** | Abhijit. Agree on the migration with Garvit first |
| Recruiter dashboard. **Not implemented:** the page is a placeholder | Abhijit |
| Live AI evaluation | Garvit |
| Hosting, a production Supabase project and a production Anthropic key | Shared |
