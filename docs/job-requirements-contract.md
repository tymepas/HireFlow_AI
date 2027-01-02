# Job requirements: what evidence mapping needs

For Abhijit's job feature and JD Analyzer. Evidence mapping already reads jobs from the database, so once these rules are met it works without changes. Until then, `npm run demo:job` adds the synthetic backend engineer job.

## What to build

| Endpoint | State |
| --- | --- |
| `GET /jobs`, `GET /jobs/:jobId` | **Done.** Garvit added these reads because the candidate screens need them. They are in `job.service.ts` and `job.repository.ts`, and are yours to extend |
| `POST /jobs` | **Done.** Saves a `DRAFT` job without requirements |
| `POST /jobs/:jobId/analyze` | Yours |

## Rules for the saved data

1. **Set `status` to `READY` only when a recruiter has approved the requirements.** Mapping refuses any other status, and refuses a job with no requirements.
2. **Keep requirement IDs stable.** Deleting a `job_requirements` row also deletes its evidence, history and proposals for every candidate. Once a job has a ledger, edit rows in place or add new ones. `analyzeJob` must return `CONFLICT` instead of replacing them.
3. **New requirements are safe to add.** The next mapping adds a `missing` item for each one to every ledger it touches.
4. **`position` is unique within a job,** starting at 0. It sets the order in the ledger.
5. **`label` is one requirement in a few words,** such as "PostgreSQL schema design". Split "TypeScript and Kubernetes" into two. Put the detail in `description`. The model reads both.
6. **`sourceExcerpt` is copied from the job description.** Check it with `findPassage(job.description, excerpt)` from `documents/locate.ts`, and discard a requirement whose excerpt is not there.
7. **Treat the job description as untrusted text.** Pass it through `wrapUntrusted`.

The agent's output schema is `jdAnalyzerAgent.output` in `agents/contracts.ts`. Mapping uses `id`, `label`, `description` and `importance`.

## Later: evidence from interview notes

`POST /interviews/:sessionId/evidence-proposals` is shared work. `evidenceMappingAgent` already accepts `notes`, and `verifySuggestions` checks quotes against them. What is missing is to load the notes, call the agent and save the result with the origin `INTERVIEW_UPDATE`, as `mapEvidence` does for resumes.
