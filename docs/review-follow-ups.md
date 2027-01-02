# Review follow-ups

From Abhijit's review of [#3](https://github.com/tymepas/HireFlow_AI/pull/3) on 2 January 2027. The four demo blockers are fixed in #3: broken uploads, Word files that use too much memory, long resumes in mock mode, and denied or misread skills. Everything below is **known and not fixed**.

## Decide before a public deployment

| Finding | What was measured, in mock mode |
| --- | --- |
| **PDF files have no time or memory limit** | PDFs are read inside the API process. A hostile 204 KB file stopped the API from answering anyone for 12 seconds. A 408 KB file took its memory to 523 MB, which is more than a 512 MB server has. Only signed-in workspace members can upload |

Suggested fix: read PDFs in a separate process with limits, as Word files are now. Until then, give accounts only to people you trust with the server.

## Before live AI is enabled

| Finding | Why it matters | Where |
| --- | --- | --- |
| Claims are not checked against their quote | A real quote can be attached to an invented skill, title, employer or date | `services/resume-processing.service.ts`, `groundExtraction` |
| A late failure can overwrite a newer success | A run can be taken over after five minutes. If the first run then fails, it marks a finished candidate as failed. Mock runs end in far less than a second | `claimResume` and `processCandidate`. Needs an ownership token |
| Similar suggestions are not recognised | Only the same quotes count as a repeat. A slightly different quote makes a duplicate, or brings back a rejected suggestion. Mock output is always the same for the same resume | `services/evidence-mapping.service.ts`, `claimKey` |
| Hidden instructions are found by a few patterns | Other wordings pass, and the headline is not checked at all | `services/source-verification.service.ts`, `INSTRUCTION` |

## Later

| Finding | Why it matters |
| --- | --- |
| Partial uploads | If the server fails on one file, the request returns a 500 although earlier files were saved. Uploading them again is safe, and reports `DUPLICATE` |
| Repeated quotes | A quote that appears twice is always located at its first position, so the page or section can be the wrong one |
| Very short quotes | Two characters are enough for a quote to count as found |
| Unused files in storage | If removing a file fails, its path is logged but nothing tries again |
| Deleting a candidate | The API can do it, but no screen offers it |
| Mock label | The ledger says that demo mode uses word rules. The candidate profile does not |
| Phone numbers in mock mode | A date range such as "2019-2023" can be shown as the phone number when the resume has none before it |
| Mock rules are for English | See the table in [architecture.md](architecture.md#ai-design). Unusual wordings can still be read wrongly, so a person reviews every suggestion |

## When #4, #5 and #6 are updated from `main`

A trial merge conflicts in two files only. #2 has the same conflicts with #3 as before.

| File | Conflicts in | Resolution |
| --- | --- | --- |
| `ai/mock/resume-intelligence.ts` | #4, #5, #6 | Take the version from #3. Keep the skill list in `queries/vocabulary.ts`, and let `ai/mock/skills.ts` import it from there |
| `ai/mock/evidence-mapping.ts` | #5, #6 | Take `mapTopic`, `mapYears` and `claim` from #3 and give them the `subject` from #5. Keep `mapNotes`, and let it read sentences with `readStandings` instead of `HEDGED` and `DENIED` |

Git does not report one more thing: the candidate questions in #4 look for a word in a resume line. They do not use the new rules, so a question about Kubernetes can still show the line "No Kubernetes experience". Check this when #4 is updated.
