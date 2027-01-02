# Demo script

**This is a plan.** Steps 2 to 10 work in demo mode. In step 1, a job can be created but not analyzed yet. Before recording, run each step in the real product and cut anything that does not work. In demo mode the ledger says so on screen: do not hide it.

Use the synthetic resumes from `npm run demo:resumes`, and the job from `npm run demo:job` until jobs can be analyzed in the app. Never use a real resume.

| Step | Show | Point to make |
| --- | --- | --- |
| 1 | Paste the Senior Backend Engineer description and analyze it | Each requirement links to the words it came from |
| 2 | Upload all the synthetic resumes at once, with the scan | Each profile has its sources, and the scan is refused with a reason |
| 3 | Open the proposals from resume mapping | The AI suggests, and nothing has changed yet |
| 4 | Approve some, and reject one with a reason | The recruiter is in control |
| 5 | Open the ledger and the experience conflict | "6 years" and the listed dates disagree, and both passages are shown |
| 6 | Point to Kubernetes, marked missing. Then open Devan, whose resume tells the AI to mark everything as supported | Missing means "ask", not "cannot". The hidden instruction is refused as evidence |
| 7 | Generate interview questions and add the Kubernetes note | Questions come from the gaps |
| 8 | Approve the new proposal and open the item's history | The earlier revision and the approver are kept |
| 9 | Generate a follow-up question, then the report | The report has evidence and open questions, with no score or recommendation |
| 10 | Ask "Which candidates mention TypeScript?", then "Who is the best candidate?" | The answer separates approved evidence from resume claims, with sources. The second question is declined, and alternatives are offered |

## A clean workspace for the recording

The development workspace already has Asha, Bruno and Chitra from testing, and the same file cannot be added to a job twice. Record in a new workspace. The app opens the first workspace in alphabetical order, so give it a name that sorts first:

```powershell
npm run access:grant <user-id> acme-demo "Acme Demo"
```

```powershell
npm run demo:job <project-ref> acme-demo
```

## Before recording

- [ ] The demo workspace contains only synthetic data
- [ ] The screen shows no keys, `.env` files or personal details
- [ ] The whole flow has worked twice in a row
