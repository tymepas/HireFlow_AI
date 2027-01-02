# Review follow-ups

From Abhijit's review of [#3](https://github.com/tymepas/HireFlow_AI/pull/3) on 2 January 2027. The four demo blockers are fixed in #3: broken uploads, Word files that use too much memory, long resumes in mock mode, and denied or misread skills. So is the same risk in PDF files.

His reviews of [#4](https://github.com/tymepas/HireFlow_AI/pull/4) on the same day are answered in #4: H1 to H4, M1, M3, M4, M6 and contact privacy. Everything below is **known and not fixed**.

## Before a public deployment

| Finding | Why it matters |
| --- | --- |
| The number of simultaneous uploads is not limited | Each upload request can hold 51 MB in the API until its files are saved. Only signed-in workspace members can upload. See [the memory the server needs](upload-limits.md#memory-the-server-needs) |
| A connected client can still slow down other uploads | Disconnecting cancels its work, but while it stays connected, each of its documents can take one turn of up to 10 seconds. There is no limit per user |

## Before live AI is enabled

| Finding | Why it matters | Where |
| --- | --- | --- |
| Claims are not checked against their quote | A real quote can be attached to an invented skill, title, employer or date | `services/resume-processing.service.ts`, `groundExtraction` |
| **A2:** an old run can overwrite a newer result | A run can be taken over after five minutes, and the first one is never told. **If it fails late,** it marks a finished candidate as `FAILED`. **If it succeeds late,** its older profile silently replaces the newer one, and nothing looks wrong. Mock runs end in far less than a second | `claimResume`, and both the success and the failure path of `processCandidate`. Needs an ownership token, which needs a migration |
| Similar suggestions are not recognised | Only the same quotes count as a repeat. A slightly different quote makes a duplicate, or brings back a rejected suggestion. Mock output is always the same for the same resume | `services/evidence-mapping.service.ts`, `claimKey` |
| **M5: a model's search plan is only partly checked** | The code checks its topics against the question, but not its states, its kind or "all" against "any". A model could turn "no approved evidence" into "supported" | `queries/plan.ts`, `isFaithful`. `readStatus` already reads the states from the question |
| Hidden instructions are found by a few patterns | Other wordings pass, and the headline is not checked at all | `services/source-verification.service.ts`, `INSTRUCTION` |

## Later

| Finding | Why it matters |
| --- | --- |
| Hostile resumes that repeat denials | Found in the review of #4. A resume made of very many denials, such as "no X, no Y", takes longer to search than an ordinary one. Only signed-in members can upload |
| A rare 500 when an audit event is written | Seen now and then in the review of #4. The cause is not known, and it has not been reproduced here. The question is then not answered. Asking again works |
| Partial uploads | If the server fails on one file, the request returns a 500 although earlier files were saved. Uploading them again is safe, and reports `DUPLICATE` |
| PDF pages without readable content | A page whose content is missing or cannot be decoded may be accepted as an empty page, without a warning. A scanned page also gives no text. A PDF is refused as a scan only when no page has any text, so a mixed file can lose pages unnoticed |
| Repeated quotes | A quote that appears twice is always located at its first position, so the page or section can be the wrong one |
| Very short quotes | Two characters are enough for a quote to count as found |
| Unused files in storage | If removing a file fails, its path is logged but nothing tries again |
| Deleting a candidate | The API can do it, but no screen offers it |
| Mock label | The ledger says that demo mode uses word rules. The candidate profile does not |
| Phone numbers in mock mode | A date range such as "2019-2023" can be shown as the phone number when the resume has none before it |
| M2: everyday words read as a status | In a question, "open" means unresolved evidence. So "Who mentions open source?" is not understood |
| Identity words that no list has | "Who mentions X?" can find one when a requirement contains it. "Who is X?" and "X candidates" cannot. See [architecture.md](architecture.md#candidate-pool-questions) |
| Some legitimate topics are declined | Words such as "visa", "medical" and "family" are always declined, also for a job in that field |
| Mixed questions are refused | "Who mentions A and has no approved evidence for B?" and "A/B" are not answered. They need two searches, or a plan with a status for each topic |
| Privacy can hide real text | A lowercase "engineer @ booking.com" or a long number is treated as contact details. Other profile links, such as GitHub, are not |
| L1 to L6 of #4 | Cutting of source passages, the origin of missing evidence, loading whole resumes that are not needed, errors in live mode, and more than one page in the job picker. Suggested questions that would be declined are no longer offered |
| Draft requirements in a candidate's ledger | Pool questions leave them out. `GET /jobs/:jobId/candidates/:candidateId/ledger` still lists them, as `missing`, for a resume from when drafts still took them. New uploads need a `READY` job |
| Mock rules are for English | See the table in [architecture.md](architecture.md#ai-design). Unusual wordings can still be read wrongly, so a person reviews every suggestion |

## Creating jobs

Repeating a request that got no answer is safe: see [creating a job](api-contracts.md#creating-a-job). These cases can still create a job twice, or surprise the recruiter:

| Case | What happens |
| --- | --- |
| The details are changed before the next try, also by one letter | They count as another job. The form warns about the first one, but not after a reload |
| The next try is in another tab or browser, or after the tab was closed | The key is kept in the tab's session storage only, so a second job is created |
| The recruiter wants a second, identical job while the first is unconfirmed | The first try after that returns the existing job. The one after it creates the second |

## Merging the pull requests

- **#3, #4 and #5 are in `main`.** In #5, `ai/mock/evidence-mapping.ts` was the only conflict. Notes are read with the same rules as resumes (`readStatements` and `readStandings`).
- **#6 contains all of `main`.** Its only conflict was in `apps/api/test/support/fake-supabase.ts`, where both new fields of `state` are kept: `afterStore` and `dataApi`.
- **#2 comes last.** Its conflicts and steps are in [team-handoff.md](team-handoff.md#updating-2).
