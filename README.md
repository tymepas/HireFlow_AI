# HireFlow AI

HireFlow helps recruiters map documented candidate evidence to job requirements, see what is still unanswered, and run more consistent interviews. Every claim links to the passage it came from. Recruiters approve every change to the evidence and make every hiring decision: HireFlow does not select, reject, score or rank candidates.

Built for the Agentic AI Hackathon 2027 by Product Space.
**Problem Statement 3:** AI Candidate Screening & Interview Intelligence Agent.
**Team:** Garvit Mathur and Abhijit Manna.
**Deadline:** 3 January 2027, 11:59 PM IST.

## Status

**These parts work end to end, in demo mode:** upload a resume, extract a profile, get suggested evidence for each job requirement, approve or reject it, see the history, and ask questions about the candidate pool with sourced answers.

In demo mode (`AI_MODE=mock`) simple word rules stand in for the AI. They read the actual resume, so different resumes give different results, but they do not show what a real model would do. On the real model, five synthetic resumes gave no invented evidence and resisted a hidden instruction, but 18 of 25 evidence states matched against a target of 21. See the [evaluation](docs/ai-evaluation.md).

| Area | State |
| --- | --- |
| Sign-in, workspaces and access checks | Working, tested on a Supabase development project |
| Resume upload (PDF, DOCX, TXT) to private storage | Working, tested on a Supabase development project |
| Resume Intelligence and Evidence Mapping agents | Working in demo mode. Live: safe but more cautious than expected, with a partial pass |
| Evidence ledger, suggestions, approval and history | Working, tested on a Supabase development project |
| Candidate pool questions | Working in demo mode, where keywords are matched, and tested on Supabase. Unsupported questions are refused. Live interpretation is untested |
| Candidate and evidence screens | Working, inside the application shell |
| Creating, listing and reading jobs | Working. Creating is not yet tried on a Supabase project. Only `npm run demo:job` adds a job with requirements for now |
| Interview questions, notes, follow-ups, reports and audit history | Built, in mock mode |
| Analyzing jobs | Working in demo mode, tested locally only. Live analysis is untested. Approving the requirements is built, but needs a migration that is not applied yet, so the job stays a draft until then |
| Recruiter dashboard | Built, tested locally only. Shows what waits for the recruiter, upcoming interviews and recent activity |
| Production deployment | Not started |

## Run it locally

You need Node.js 24.11 or later (24.x) and npm 11. Use npm only: the repository has one `package-lock.json` and no other package manager is supported.

```powershell
npm ci
```

```powershell
npm run dev
```

Open <http://localhost:3000>. Without a Supabase project, the page says that sign-in is not set up. With one, it opens sign-in, or the dashboard if you are signed in. The API runs at <http://localhost:4000/api/v1/health>.

No environment file is needed for this. To sign in, [connect a Supabase project](docs/supabase-setup.md) first. To change other settings, copy the placeholders and edit the copies:

```powershell
Copy-Item .env.example .env
```

```powershell
Copy-Item apps/web/.env.example apps/web/.env.local
```

## Try the resume workflow

You need a [configured Supabase project](docs/supabase-setup.md) and a workspace. Then:

1. Add the synthetic job. `<project-ref>` is the first part of your Supabase URL:

   ```powershell
   npm run demo:job <project-ref> northwind-demo
   ```

2. Create the synthetic resumes in `demo-resumes`:

   ```powershell
   npm run demo:resumes
   ```

3. Run `npm run dev`, sign in, open <http://localhost:3000/candidates> and upload them.
4. Open a candidate, choose **Find evidence**, and approve or reject the suggestions.
5. Go back to **Candidates**, choose **Ask about candidates** and try an example question.

## Commands

Run these from the repository root.

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the shared package, API and web app in watch mode |
| `npm run lint` | Lints every workspace |
| `npm run typecheck` | Checks types in every workspace |
| `npm test` | Runs the unit and database tests |
| `npm run build` | Builds everything for production |
| `npm run verify:shared` | Checks that both apps can import the built shared package |
| `npm run db:validate` | Validates the Prisma schema. Needs no database |
| `npm run test:e2e` | Runs browser tests against the production build. Run `npm run build` first |
| `npm run test:e2e:auth` | Runs browser tests of sign-in and the resume workflow, with a local stand-in for Supabase. Stop `npm run dev` first |
| `npm run supabase:check` | Checks the configured Supabase project. Changes nothing |
| `npm run supabase:verify-review` | Tests evidence review on a development project with synthetic records, then deletes them |
| `npm run demo:job` | Adds the synthetic job to a workspace on a named development project |
| `npm run demo:resumes` | Writes the synthetic resumes to `demo-resumes` |
| `npm run ai:evaluate` | Runs the resume agents on the synthetic cases. Free in mock mode |
| `npm run supabase:verify-resumes` | Tests the resume workflow on a development project, and keeps three synthetic candidates |
| `npm run supabase:verify-queries` | Tests candidate questions against the candidates already in a development workspace |
| `npm run supabase:verify-interviews` | Tests an interview, from questions to a saved report, on a development workspace |
| `npm run access:grant` | Gives a user access to a workspace. See [setup](docs/supabase-setup.md) |

The `test:e2e` commands need a browser. To use the installed Microsoft Edge, run `$env:PLAYWRIGHT_CHANNEL = "msedge"` first. Otherwise run `npx playwright install chromium` once.

## Environments

The full list of settings is in [.env.example](.env.example) (API) and [apps/web/.env.example](apps/web/.env.example) (browser).

| | Development | Production |
| --- | --- | --- |
| Anthropic key | Each developer's own key, in their own `.env` | A dedicated key created by Abhijit, stored only in Render |
| Supabase | A development project | A separate production project |
| API settings | Root `.env` | Render environment variables |
| Web settings | `apps/web/.env.local` | Vercel environment variables |

- `AI_MODE=mock` is the default and costs nothing. `AI_MODE=live` needs `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`.
- With `NODE_ENV=production`, the API refuses to start without `DATABASE_URL`, `DATABASE_CA_CERT`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
- Without `NODE_ENV`, nothing connects to a remote database unless `DATABASE_CA_CERT` is set. Use `NODE_ENV=development` for a development project.
- Never share keys between developers or reuse a development key in production.
- Anything named `NEXT_PUBLIC_` is visible to every visitor.

## Who owns what

| Garvit | Abhijit | Shared |
| --- | --- | --- |
| Anthropic provider and AI reliability | Application shell and design system | Architecture and `packages/shared` |
| Resume Intelligence, Evidence Mapping and Interview Intelligence agents | JD Analyzer agent | Database schema and migrations |
| Document processing and source verification | Dashboard and job management | Orchestration and integration |
| Candidates, evidence ledger, proposal review and Interview Studio | Job management and requirement approval | CI, deployment and documentation |
| Candidate queries, evaluation reports and audit history UI | Recruiter dashboard and PR reviews | Testing |

## Working together

- Garvit works on `feature/garvit-candidate-evidence`, Abhijit on `feature/abhijit-job-interview`. Merge to `main` through small pull requests with CI passing.
- **Agree first, then merge quickly,** for changes to `packages/shared`, `apps/api/prisma`, `apps/api/src/orchestration`, root configuration or `package-lock.json`.
- Add a new migration for each database change. Never edit one that is already on `main`.
- If `package-lock.json` conflicts, take the version on `main` and run `npm install` again.
- Use synthetic data only. This repository is public: never commit real resumes, keys or `.env` files.

## Next

1. **Abhijit:** requirement approval, following the [requirements contract](docs/job-requirements-contract.md).
2. **Abhijit:** the recruiter dashboard.
3. **Garvit:** the live AI evaluation, once approved.
4. **Together:** deployment and the demo.

## Documentation

- [Problem statement](docs/problem-statement.md): what we are solving, and the limits we set
- [Architecture](docs/architecture.md): system overview, AI design and security boundaries
- [Low-level design](docs/lld.md): code layout, database and how to add a feature
- [Authentication](docs/auth.md): how to use sign-in in screens and endpoints
- [Supabase setup](docs/supabase-setup.md): connecting a development project
- [Production setup](docs/deployment.md): Supabase, Render and Vercel, with every setting
- [Acceptance test](docs/acceptance-test.md): the complete recruiter flow, checked by hand
- [API contracts](docs/api-contracts.md): endpoints, errors and shared types
- [Job requirements contract](docs/job-requirements-contract.md): what evidence mapping needs from the job feature
- [Team handoff](docs/team-handoff.md): merge sequence, conflicts and who does what next
- [Delivery readiness](docs/delivery-readiness.md): what is left before the deadline
- [AI evaluation plan](docs/ai-evaluation.md): cases, cost and targets for live testing
- [Demo script](docs/demo-script.md): planned walkthrough
