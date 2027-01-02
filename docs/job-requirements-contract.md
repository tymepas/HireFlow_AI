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

## Recording the approval

**No endpoint moves a job from `DRAFT` to `READY` yet,** and there is no audit action for it. Agree on the endpoint first. It must run only when a recruiter asks for it, never as a result of the analysis.

The audit action `JOB_REQUIREMENTS_APPROVED` needs a migration. All of this belongs in one pull request:

1. **After #6 is merged,** add the value to `AuditAction` in `prisma/schema.prisma`.
2. Add a migration of its own, with a timestamp **later than `20270102090000`**, such as `20270103090000_job_requirements_approved`. PostgreSQL cannot use a new enum value in the transaction that adds it, so do not combine it with anything that does.

   ```sql
   ALTER TYPE "AuditAction" ADD VALUE 'JOB_REQUIREMENTS_APPROVED' AFTER 'JOB_ANALYZED';
   ```

3. Add the value to `AuditActionSchema` in `packages/shared/src/schemas/audit.ts`. `prisma-enums.test.ts` fails if the two differ.
4. Add its label to `apps/web/src/features/audit/audit-screen.tsx`. The web typecheck fails without it.
5. Apply the migration to `hireflow-dev` **only after both developers agree,** and before running code that writes the action. `supabase:check` then expects 4 migrations, so correct "3 of 3" in the guides.

Steps 1 to 4 were tried on 2 January in a separate clone with a local database, and the migration, enum, database and interview tests passed. They are not in any branch.
