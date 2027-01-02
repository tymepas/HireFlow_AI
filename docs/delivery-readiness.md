# Delivery readiness

Status on 2 January 2027. The deadline is **3 January, 11:59 PM IST**. Nothing here has been deployed.

## The demo workflow

| Step | State | Owner |
| --- | --- | --- |
| Sign in | Ready | Garvit |
| Create a job | Built and tested locally, not yet tried on a Supabase project | Abhijit |
| Analyze its description | **Not built.** `npm run demo:job` adds the synthetic job with its requirements instead | Abhijit |
| Upload and read resumes | Ready | Garvit |
| Map evidence, then approve or reject it | Ready | Garvit |
| Ask about the candidate pool | Ready | Garvit |
| Generate interview questions, take notes, ask follow-ups | Ready in mock mode. Live questions are untested | Garvit |
| Turn notes into suggested evidence | Ready in mock mode | Garvit |
| Evaluation report | Ready | Garvit |
| Audit history screen | Ready | Garvit |
| Application shell and design | Connected to sign-in on `feature/abhijit-job-management`, not yet on `main` | Abhijit |
| Recruiter dashboard | **Not built.** The page is a placeholder | Abhijit |

### If time runs out

The steps marked ready already tell a complete story, from resumes and sourced evidence to interviews and a report. If job analysis is not finished, use the synthetic job, and say in the submission that it is planned rather than built.

## Checklist

### Integration

- [x] Ownership of the missing parts confirmed
- [x] #1, #3, #4 and #5 merged
- [ ] Review findings on #1. H1 (paging) and H2 (database verification) are fixed and wait for re-review. The details of M1 to L5 are requested from Abhijit. **M1 must be resolved before production**
- [ ] The application shell (#2) and job management merged. See [team-handoff.md](team-handoff.md#merge-sequence)
- [ ] The [acceptance test](acceptance-test.md) passed on `main`, from a clean `npm ci`

### Production environment

- [ ] A separate Supabase project, set up with [deployment.md](deployment.md): sign-ups off, ES256 keys, Data API off, private `documents` bucket
- [ ] Both migrations applied to it, **after approval**
- [ ] `DATABASE_CA_CERT` set for the API, and wherever the migrations are run
- [x] `AI_MODE` stays on `mock`, so no Anthropic key is needed. The last live run missed one of the [evaluation targets](ai-evaluation.md#what-counts-as-good-enough)

### Deployment

The exact settings are in [deployment.md](deployment.md). If it does not work in time, a recorded local demo is the fallback.

- [ ] API on Render, in the same region as its database
- [ ] Web on Vercel, with Node.js 24 and only the three `NEXT_PUBLIC_` settings
- [ ] `CORS_ORIGINS` set to the exact production address from Vercel
- [ ] The acceptance test passed on the deployed site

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
