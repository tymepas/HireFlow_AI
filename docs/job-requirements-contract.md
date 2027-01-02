# Job requirements: what evidence mapping needs

For Abhijit's job feature and JD Analyzer. Evidence mapping already reads jobs from the database, so once these rules are met it works without changes. Until then, `npm run demo:job` adds the synthetic backend engineer job.

## What to build

| Endpoint | State |
| --- | --- |
| `GET /jobs`, `GET /jobs/:jobId` | **Done.** Garvit added these reads because the candidate screens need them. They are in `job.service.ts` and `job.repository.ts`, and are yours to extend |
| `POST /jobs` | **Done.** Saves a `DRAFT` job without requirements |
| `POST /jobs/:jobId/analyze` | **Done.** Saves requirements and leaves the job a `DRAFT`. See [how it works](#how-the-analysis-works) |

## Rules for the saved data

1. **Set `status` to `READY` only when a recruiter has approved the requirements.** Mapping refuses any other status, and refuses a job with no requirements.
2. **Keep requirement IDs stable.** Deleting a `job_requirements` row also deletes its evidence, history and proposals for every candidate. Once a job has a ledger, edit rows in place or add new ones. `analyzeJob` replaces requirements only [before anything depends on them](#analyzing-a-draft-again).
3. **New requirements are safe to add.** The next mapping adds a `missing` item for each one to every ledger it touches.
4. **`position` is unique within a job,** starting at 0. It sets the order in the ledger.
5. **`label` is one requirement in a few words,** such as "PostgreSQL schema design". Split "TypeScript and Kubernetes" into two. Put the detail in `description`. The model reads both.
6. **`sourceExcerpt` is copied from the job description.** Check it with `findPassage(job.description, excerpt)` from `documents/locate.ts`, and discard a requirement whose excerpt is not there.
7. **Treat the job description as untrusted text.** Pass it through `wrapUntrusted`.

The agent's output schema is `jdAnalyzerAgent.output` in `agents/contracts.ts`. Mapping uses `id`, `label`, `description` and `importance`.

## How the analysis works

`analyzeJob` in `job-analysis.service.ts`:

1. **Claims the job** by setting it to `ANALYZING`, and reads the description it will analyze. Of several simultaneous requests, one gets the claim and the others get `CONFLICT`. So does a job that is `READY` or `ARCHIVED`.
2. **Runs the agent** outside any transaction, for at most 9 minutes (`ANALYSIS_DEADLINE_MS`). That includes the SDK's own retries and any `Retry-After`. The web page waits 10 minutes, and another analysis may take over after 12.
3. **Checks the answer** in `requirement-grounding.ts`, and trusts none of it:
   - `sourceExcerpt` becomes the whole sentence or line around the quote, and `description` is the same text on one line. The model's description is never saved.
   - `label` is kept only if every telling word, number and level is in that sentence. With a number or level ("10 years", "senior", "degree") its words must also be in the same order, with no other meaningful word, comma or clause between them. Otherwise the sentence's own words replace it. If they share nothing, the requirement is discarded.
   - What is named only to leave it out is discarded: "no Kubernetes", "but not PHP", "instead of Java".
   - What the description says is not required is discarded. What it calls optional is `PREFERRED`. Both also follow from the heading above it.
   - Wording about who a person is, and instructions to an AI tool, are discarded, wherever they are: in the description, or in the model's label or description.
   - Requirements with the same label are merged, and "required" wins over "preferred".
4. **Saves** the requirements, the status `DRAFT` and the audit event `JOB_ANALYZED` together, but only if the claim is still its own and nobody added or changed requirements meanwhile. The event names the recruiter who asked.

| Outcome | Answer | Job |
| --- | --- | --- |
| Requirements found | 200, with the number `discarded` and the passages in `discardedSources` | `DRAFT`, waiting for approval |
| The description states none, or only ones that may not be saved | 200, with an empty list, the number `discarded` and the passages | `DRAFT`, and can be analyzed again |
| The AI service fails or takes too long, or nothing it returned is supported | `AI_UNAVAILABLE` or `AI_INVALID_OUTPUT` | `FAILED`, and can be analyzed again. A job that had requirements keeps them and stays a `DRAFT` |
| The server stops during the analysis | None | `ANALYZING`. After 12 minutes it can be analyzed again. If that request may not replace the requirements the job has, it gets `CONFLICT` and the job goes back to `DRAFT` with everything it had |

The claim is the job's `updatedAt`, so this needs no migration. **Anything else that changes a job while it is `ANALYZING` makes that analysis end with `CONFLICT`,** and its result is not saved. The approval must change only a `DRAFT` job that has requirements.

**These checks are word rules, not understanding.** They know the usual phrases in English, and a few in German, French, Spanish, Portuguese, Italian, Dutch, Hindi, Chinese and Japanese. In any other language a "not required" can be missed, so a recruiter must compare the list with the description before approving it. Known gaps:

- **Word order, "no X", "not X" and "instead of X" are checked in English only.** "Python statt Java" can still give "Java". The phrases in the other languages are a few common ones, and accented letters that are stored as two characters are not recognized.
- **Word order is checked only for labels with a number or level.** Other labels need all their words in the sentence, in any order, so that "Vue or React" may stand for "React or Vue".
- **The rules cannot tell who a sentence is about.** "We have 10 years of experience helping banks migrate to Java" no longer gives "10 years of Java", but the sentence itself, or "10 years of experience", can still be saved as a requirement.
- **Some real requirements are discarded.** "No travel, Python or Go" reads like a list of things that are not wanted, and "Polish and improve the UI" like a nationality. They count in `discarded`.

### Analyzing a draft again

A request with `{ "replaceUnapproved": true, "requirementIds": [...] }` replaces the requirements, under new IDs, when all of this is true. It is checked at the claim and again, under a lock, when the result is saved:

- `requirementIds` names exactly the requirements the job has, in any order. The page sends the ones it shows, so a tab from before another analysis gets `CONFLICT` and cannot replace a list it never displayed.
- The job is not `READY` or `ARCHIVED`, so nobody has approved them.
- No evidence item, interview question or source refers to any of them. **Uploading a resume to the job is enough to prevent it,** because that creates a ledger with an item for each requirement.

The old requirements stay until the new ones are saved, and when the new analysis fails or finds nothing. Without the flag or the IDs the answer is `CONFLICT`. Leaving out the IDs means that the page shows no requirements, which is right for a first analysis.

**Uploads and analyses wait for each other.** An upload locks the job (`lockJobForLedger`, `FOR SHARE`) and reads its requirements under that lock, in the transaction that saves the ledger. So it either finishes first, and the analysis then replaces nothing and gets `CONFLICT`, or it uses the new requirements. Uploading stays possible while a job is `ANALYZING`. Use the same function before anything else creates a ledger for a job that is not `READY`.

The number `discarded` is in the answer and the audit event, but not on the job. The passages are only in the answer, and not in the audit event or the logs. Showing either after a reload would need a new column, and so a migration.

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
