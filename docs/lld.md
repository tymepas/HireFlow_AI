# Low-level design

## Code layout

```text
apps/api/src
  app.ts            Middleware order. Creates the app without starting it
  server.ts         Loads settings, starts and stops the server
  config/           Environment and logger
  routes/           Connects contracts to controllers
  controllers/      HTTP in and out. No business logic
  services/         Business rules. Calls agents and repositories
  repositories/     Database access. Every method takes a workspaceId
  middleware/       Request ID, logging, workspace, validation, errors
  ai/               Provider interface, Anthropic and mock providers
  agents/           Input and output contract for each agent
  prompts/          Shared prompt rules and untrusted-text wrapper
  orchestration/    Runs one agent with validation and logging
  schemas/          Schemas private to the API, such as the environment
apps/api/prisma     Schema and migrations
apps/web/src
  app/              Pages
  components/       Feature components. components/ui holds shadcn/ui
  lib/api-client.ts Typed client built on the shared contracts
  styles/tokens.css Design tokens. Abhijit owns this file
packages/shared/src
  schemas/          Entities and enums
  contracts/        Endpoints and request bodies
  fixtures/         Synthetic data
```

## Shared package

Both apps import types, schemas and contracts from `@hireflow/shared`, and synthetic data from `@hireflow/shared/fixtures`. The package is compiled to `dist`. `npm run dev` rebuilds it as you edit.

Evidence states, review statuses and source types are lowercase (`supported`, `proposed`, `resume`), as agreed by the team. All other enums are uppercase (`READY`). Prisma uses the same values, and `test/prisma-enums.test.ts` fails if the two differ.

## Database

```mermaid
erDiagram
  Workspace ||--o{ Job : has
  Workspace ||--o{ Candidate : has
  Workspace ||--o{ AuditEvent : records
  Job ||--o{ JobRequirement : defines
  Job ||--o{ SourceDocument : "described by"
  Candidate ||--o{ SourceDocument : "resumes"
  Job ||--o{ EvidenceLedger : has
  Candidate ||--o{ EvidenceLedger : has
  EvidenceLedger ||--o{ EvidenceItem : contains
  JobRequirement ||--o{ EvidenceItem : "evidenced by"
  EvidenceItem ||--|{ EvidenceRevision : history
  EvidenceItem ||--o{ EvidenceChangeProposal : "may change"
  EvidenceChangeProposal |o--o| EvidenceRevision : "applied as"
  SourceDocument ||--o{ SourceReference : quoted
  InterviewNote ||--o{ SourceReference : quoted
  EvidenceLedger ||--o{ InterviewSession : explored
  InterviewSession ||--o{ InterviewQuestion : asks
  InterviewSession ||--o{ InterviewNote : records
  InterviewNote ||--o{ InterviewQuestion : "prompts follow-up"
  InterviewSession ||--o{ EvaluationReport : summarized
```

Rules the database enforces:

- **Isolation.** Relations use composite keys such as `(job_id, workspace_id)`, so a row cannot point into another workspace.
- **Evidence.** `supported` and `partial` need a source, `missing` has none, and a conflict needs two sources and an explanation.
- **Source references.** Each belongs to one candidate and requirement and points to a real document or note. Evidence and proposals store reference IDs. A trigger checks that proposals cite references that exist for the same candidate and requirement.
- **Review.** A proposal's content is frozen, and it is reviewed once. Ledger items change only through an approved proposal made against the current revision.
- **Append-only.** Revisions, source references, notes and audit events cannot be updated.
- **Deletion.** Deleting a candidate removes all their records. A cited document or note cannot be deleted alone. Audit events remain, so they must never contain personal data.

The checks and triggers are hand-written at the end of the [initial migration](../apps/api/prisma/migrations/20270102000000_init/migration.sql), because Prisma's schema language cannot express them. Prisma does not notice if they go missing, but `test/database.test.ts` does.

## Approving a proposal

`approveProposal` in `evidence.repository.ts` runs in one transaction:

1. Mark the proposal approved, but only if it is still `proposed`.
2. Update the item, but only if it is still at the proposal's `baseRevision`.
3. Add the revision, with the proposal and reviewer IDs.
4. Increase the ledger version and add an audit event.

If step 2 finds a newer revision, everything rolls back and the proposal stays open. `rejectProposal` does step 1 as a rejection and adds an audit event.

Both take a `reviewerId`. It must come from a verified session, never from a request body. That is why the endpoints are still `proposed`.

## Changing the database

1. Edit `prisma/schema.prisma`, and the matching enum in `packages/shared` if there is one.
2. With a development `DATABASE_URL` in `.env`, run `npx prisma migrate dev --create-only --name <change>` in `apps/api`, then read the SQL.
3. New tables also need `ENABLE ROW LEVEL SECURITY` in the migration.
4. Run `npm test`. Update the database test to load the new migration as well.
5. Apply it with `npm run db:migrate:deploy -w @hireflow/api`.

To generate SQL without a database, `prisma migrate diff` still needs some `DATABASE_URL` set, even a fake one. Without it, Prisma 7.10 prints nothing and reports success.

## Adding an endpoint

1. Check its contract in `packages/shared/src/contracts/endpoints.ts`. Agree any change with the other developer.
2. Write the controller. `parseRequest` validates the input and types it:

   ```ts
   const { body } = parseRequest(endpoints.createJob, req);
   ```

3. Mount the route behind `requireWorkspace` in `routes/index.ts`.
4. Set the contract's `status` to `"implemented"`. This removes the `501` response. Update the contract test that lists implemented endpoints.
5. Call it from the web app. The response is validated and typed:

   ```ts
   const job = await apiRequest(endpoints.createJob, { workspaceId, body });
   ```

Until the endpoint exists, build the UI with fixtures such as `jobDetailFixture`.

## Adding an agent

1. Replace `buildPrompt: null` in `agents/contracts.ts` with a function that returns `system` and `prompt`.
2. Put `UNTRUSTED_CONTENT_RULES` in the system prompt, and pass resume, job description and note text through `wrapUntrusted`.
3. Call `orchestrator.run(agent, input, { requestId })` from a service.
4. For evidence, run `verifyPassages` and save only what passes, as proposals.

## Main choices

| Choice | Why |
| --- | --- |
| TypeScript 6.0, not 7 | Next.js and typescript-eslint tooling supports versions below 6.1 |
| Prisma 7.10, not 8 | The Prisma 8 command-line tool has no matching `@prisma/client` release |
| ESLint 10 without `eslint-config-next` | That package needs plugins that do not support ESLint 10, and ESLint 9 is no longer supported. The Next.js and React Hooks rules are enabled directly. Accessibility lint rules are not |
| `overrides` for `effect` and `mysql2` | Patched versions of packages used by the Prisma command-line tool. Remove them when Prisma updates |
| PGlite in tests | Real PostgreSQL behaviour without Docker or a shared database |
