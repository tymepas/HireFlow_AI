# Delivery readiness

Status on 2 January 2027. The deadline is **3 January, 11:59 PM IST**. Nothing here has been deployed.

## The demo workflow

| Step | State | Owner |
| --- | --- | --- |
| Sign in | Ready | Garvit |
| Create a job and analyze its description | **Not on GitHub.** `npm run demo:job` adds the synthetic job instead | Abhijit |
| Upload and read resumes | Ready | Garvit |
| Map evidence, then approve or reject it | Ready | Garvit |
| Ask about the candidate pool | Ready | Garvit |
| Generate interview questions, take notes, ask follow-ups | Ready in mock mode. Live questions are untested | Garvit |
| Turn notes into suggested evidence | Ready in mock mode | Garvit |
| Evaluation report | Ready | Garvit |
| Audit history screen | Ready | Garvit |
| Application shell and design | Open as #2, not yet connected to sign-in | Abhijit |

### If time runs out

The steps marked ready already tell a complete story, from resumes and sourced evidence to interviews and a report. If job analysis is not finished, use the synthetic job, and say in the submission that it is planned rather than built.

## Checklist

### Integration

- [x] Ownership of the missing parts confirmed
- [ ] #1 reviewed and merged
- [ ] Review findings on #1. H1 (paging) and H2 (database verification) are fixed and wait for re-review. The details of M1 to L5 are requested from Abhijit. **M1 must be resolved before production**
- [ ] #3, #2, #4 and the interview branch merged in the order in [team-handoff.md](team-handoff.md#merge-sequence)
- [ ] The whole demo run once on `main`, from a clean `npm ci`

### Production environment

- [ ] A separate Supabase project, set up with [supabase-setup.md](supabase-setup.md): sign-ups off, ES256 keys, Data API off, private `documents` bucket
- [ ] Both migrations applied to it, **after approval**
- [ ] `DATABASE_CA_CERT` set for the API, and wherever the migrations are run
- [ ] A dedicated Anthropic key from Abhijit, with a spending limit set in the Anthropic Console
- [ ] A decision on `AI_MODE`. Stay on `mock` unless the [evaluation targets](ai-evaluation.md#what-counts-as-good-enough) are met. The last run missed one

### Deployment

- [ ] API on Render, in the region closest to its database
- [ ] Web on Vercel, with only the three `NEXT_PUBLIC_` settings
- [ ] `CORS_ORIGINS` set to the exact Vercel address
- [ ] `/api/v1/health` checked, then sign-in, one upload and one approval

Proposed settings, **not yet tried**:

| | Render (API) | Vercel (web) |
| --- | --- | --- |
| Root directory | Repository root | `apps/web` |
| Node.js | 24 | 24 |
| Build | `npm ci --include=dev && npm run prepare:packages && npm run build -w @hireflow/api` | `cd ../.. && npm run build -w @hireflow/shared && npm run build -w @hireflow/web` |
| Start | `npm run start -w @hireflow/api` | Automatic |
| Health check | `/api/v1/health` | |

`--include=dev` matters: with `NODE_ENV=production`, npm would otherwise skip the build tools. If deployment does not work in time, a recorded local demo is the fallback.

### Controlled demo access

- [ ] One judge account, created in the Supabase dashboard, in a workspace with synthetic data only
- [ ] Its password shared privately, and the account deleted after judging
- [ ] `AI_MODE=mock` on any public address. There is no rate limit, so in live mode anyone who is signed in can spend money

### Demonstration

- [ ] A fresh workspace, as described in [demo-script.md](demo-script.md)
- [ ] The full script run twice in a row without a problem
- [ ] A recording made early, as a backup
- [ ] Mock mode stated on screen, if it is used
- [ ] The official problem statement text added to [problem-statement.md](problem-statement.md), if the submission needs it
