# Delivery readiness

Status on 2 January 2027. The deadline is **3 January, 11:59 PM IST**. Nothing here has been deployed.

## The demo workflow

| Step | State | Owner |
| --- | --- | --- |
| Sign in | Ready | Garvit |
| Create a job | Built and tested locally, not yet tried on a Supabase project | Abhijit |
| Analyze its description | Built in mock mode and tested locally, not yet tried on a Supabase project. Approving the result is built and tested locally, but **needs the fourth migration**, so until then the demo still needs `npm run demo:job` for a `READY` job | Abhijit |
| Upload and read resumes | Ready | Garvit |
| Map evidence, then approve or reject it | Ready | Garvit |
| Ask about the candidate pool | Ready | Garvit |
| Generate interview questions, take notes, ask follow-ups | Ready in mock mode. Live questions are untested | Garvit |
| Turn notes into suggested evidence | Ready in mock mode | Garvit |
| Evaluation report | Ready | Garvit |
| Audit history screen | Ready | Garvit |
| Application shell and design | Open as #2. Connected to sign-in and up to date with `main` on `feature/abhijit-job-management`, not yet on `main` | Abhijit |
| Recruiter dashboard | **Not built.** The page is a placeholder | Abhijit |

### If time runs out

The steps marked ready already tell a complete story, from resumes and sourced evidence to interviews and a report. If requirement approval is not finished, use the synthetic job for the steps after the analysis, and say in the submission that approval is planned rather than built.

## Checklist

### Integration

- [x] Ownership of the missing parts confirmed
- [x] #1, #3, #4 and #5 reviewed and merged
- [x] Review findings H1 (paging) and H2 (database verification) on #1, confirmed fixed by Abhijit
- [x] M1 (migration history) and N1 (missing `NODE_ENV`), fixed in #6, which is merged. **Both are needed before production**
- [ ] The application shell (#2) and job management merged. See [team-handoff.md](team-handoff.md#merge-sequence)
- [ ] The [acceptance test](acceptance-test.md) passed on `main`, from a clean `npm ci`

### Production environment

Owned by Abhijit.

- [ ] A separate Supabase project, set up with [deployment.md](deployment.md): sign-ups off, ES256 keys, Data API off, private `documents` bucket
- [ ] All three migrations applied to it, **after approval**
- [ ] `npm run supabase:check` shows no `FAIL` on it, and the dashboard shows that the Data API is off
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

## Known and deferred

Found in Abhijit's review of #1. None of them blocks the release, and his review has the details.

| | Finding | What it means today |
| --- | --- | --- |
| N3 | Deleted cursor proposal | If the last proposal on a page is deleted before the next page is requested, that page is empty |
| M2 | Workspace switcher | The app always opens the first workspace by name |
| M3 | Additional database audit protections | |
| L1 | Content type of approval requests | |
| L2 | Malformed addresses and NUL characters | |
| L3 | Membership removed during a request | |
| L4 | Query parameters are lost when sign-in redirects back | |
| L5 | Safeguards for `access:grant` | It checks no expected project, so read the project it prints |
