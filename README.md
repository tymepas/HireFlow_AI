# HireFlow AI

HireFlow helps recruiters map documented candidate evidence to job requirements, see what is still unanswered, and run more consistent interviews. Every claim links to the passage it came from. Recruiters approve every change to the evidence and make every hiring decision: HireFlow does not select, reject, score or rank candidates.

Built for the Agentic AI Hackathon 2027 by Product Space.
**Problem Statement 3:** AI Candidate Screening & Interview Intelligence Agent.
**Team:** Garvit Mathur and Abhijit Manna.
**Deadline:** 3 January 2027, 11:59 PM IST.

## Status

The engineering foundation and sign-in are built. This is not a finished product: **no recruiting feature works end to end yet.**

- Six endpoints are implemented: health, the current user, and listing, reading, approving and rejecting evidence proposals. The others are proposed contracts, not completed features.
- Nothing creates proposals yet, so there is nothing to review outside the tests.
- The AI agents return fixed mock output.
- Sign-in, workspace access and evidence review have been tested on a real Supabase development project, with synthetic data.
- Live Anthropic calls have not been tested, and production deployment has not been started.

| Area | State |
| --- | --- |
| Shared schemas, API contracts, synthetic fixtures | Working |
| API server: health, validation, errors, logging, CORS | Working |
| Landing page with API status | Working |
| Sign-in, workspace membership, proposal review API | Working, tested on a Supabase development project |
| Database schema and migrations | Applied to a Supabase development project |
| Private file storage | Bucket checked on Supabase. Uploads tested locally only, and nothing uses them yet |
| Anthropic provider | Tested with a fake client, never called live |
| Four AI agents | Contracts and fixed mock output only |
| Jobs, candidates, ledger, interviews, reports, queries, audit | Contracts only: these endpoints return `501` |
| Proposal review screen | Not started |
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
| `npm run test:e2e:auth` | Runs browser sign-in tests with a local stand-in for Supabase. Stop `npm run dev` first |
| `npm run supabase:check` | Checks the configured Supabase project. Changes nothing |
| `npm run supabase:verify-review` | Tests evidence review on a development project with synthetic records, then deletes them |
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
- Never share keys between developers or reuse a development key in production.
- Anything named `NEXT_PUBLIC_` is visible to every visitor.

## Who owns what

| Garvit | Abhijit | Shared |
| --- | --- | --- |
| Anthropic provider and AI reliability | Application shell and design system | Architecture and `packages/shared` |
| Resume Intelligence and Evidence Mapping agents | JD Analyzer and Interview Intelligence agents | Database schema and migrations |
| Document processing and source verification | Dashboard and job management | Orchestration and integration |
| Candidates, evidence ledger and proposal review | Interview Studio and follow-up questions | CI, deployment and documentation |
| Candidate queries | Evaluation reports and audit history UI | Testing |

## Working together

- Garvit works on `feature/garvit-candidate-evidence`, Abhijit on `feature/abhijit-job-interview`. Merge to `main` through small pull requests with CI passing.
- **Agree first, then merge quickly,** for changes to `packages/shared`, `apps/api/prisma`, `apps/api/src/orchestration`, root configuration or `package-lock.json`.
- Add a new migration for each database change. Never edit one that is already on `main`.
- If `package-lock.json` conflicts, take the version on `main` and run `npm install` again.
- Use synthetic data only. This repository is public: never commit real resumes, keys or `.env` files.

## Next phase

1. **Together:** merge sign-in, then put the application shell behind it.
2. **Abhijit:** design tokens, application shell, job endpoints and the JD Analyzer.
3. **Garvit:** resume upload, Resume Intelligence, Evidence Mapping, and the ledger and proposal review UI.
4. **Abhijit:** Interview Studio, questions, notes and follow-ups.
5. **Together:** notes to proposals, reports, candidate queries, deployment and the demo.

## Documentation

- [Architecture](docs/architecture.md): system overview, AI design and security boundaries
- [Low-level design](docs/lld.md): code layout, database and how to add a feature
- [Authentication](docs/auth.md): how to use sign-in in screens and endpoints
- [Supabase setup](docs/supabase-setup.md): connecting a development project
- [API contracts](docs/api-contracts.md): endpoints, errors and shared types
- [Demo script](docs/demo-script.md): planned walkthrough
