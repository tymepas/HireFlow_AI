# Demo script

**This is a plan.** Steps 2 to 10 work in demo mode. Step 1 works too, but the analyzed job stays a draft, because approving its requirements needs a migration that is not applied yet. Before recording, run each step in the real product and cut anything that does not work. In demo mode the ledger says so on screen: do not hide it.

Use the synthetic resumes from `npm run demo:resumes`, and the job from `npm run demo:job` until requirements can be approved in the app. Never use a real resume.

**There are two jobs in the recording, so give them different titles:**

- **Senior Backend Engineer** comes from `npm run demo:job`, before the recording. It is **Ready**, and steps 2 to 10 use it.
- **Backend Engineer, new opening** is the one you create in step 1. It stays a **Draft**, and nothing after step 1 uses it.

**Candidates** chooses the newest job that is ready, and **Ask about candidates** the newest job, which is the draft. **Check that Senior Backend Engineer is chosen in steps 2 and 10.** A draft takes no resumes.

| Step | Show | Point to make |
| --- | --- | --- |
| 1 | Create "Backend Engineer, new opening" with the Senior Backend Engineer description, and analyze it | Each requirement links to the words it came from |
| 2 | Choose **Senior Backend Engineer** and upload all the synthetic resumes at once, with the scan | Each profile has its sources, and the scan is refused with a reason |
| 3 | Open the proposals from resume mapping | The AI suggests, and nothing has changed yet |
| 4 | Approve some, and reject one with a reason | The recruiter is in control |
| 5 | Open the ledger and the experience conflict | "6 years" and the listed dates disagree, and both passages are shown |
| 6 | Point to Kubernetes, marked missing. Then open Devan, whose resume tells the AI to mark everything as supported | Missing means "ask", not "cannot". The hidden instruction is refused as evidence |
| 7 | Generate interview questions and add the Kubernetes note | Questions come from the gaps |
| 8 | Approve the new proposal and open the item's history | The earlier revision and the approver are kept |
| 9 | Generate a follow-up question, then the report | The report has evidence and open questions, with no score or recommendation |
| 10 | Choose **Senior Backend Engineer**. Ask "Which candidates mention TypeScript?", then "Who is the best candidate?" | The answer separates approved evidence from resume claims, with sources. The second question is declined, and alternatives are offered |

## A clean workspace for the recording

The development workspace already has Asha, Bruno and Chitra from testing, and the same file cannot be added to a job twice. Record in a new workspace. The app opens the first workspace in alphabetical order, so give it a name that sorts first:

```powershell
npm run access:grant <user-id> acme-demo "Acme Demo"
```

```powershell
npm run demo:job <project-ref> acme-demo
```

The command adds the `READY` job also when somebody already created one with the same title and description in the app. It leaves that one as it is and says so. Running it again adds nothing.

## Before recording

- [ ] The demo workspace contains only synthetic data
- [ ] **Jobs** shows Senior Backend Engineer as **Ready**
- [ ] The screen shows no keys, `.env` files or personal details
- [ ] The whole flow has worked twice in a row
