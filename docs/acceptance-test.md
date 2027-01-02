# Acceptance test

The complete recruiter flow, by hand, in about 20 minutes. Run it twice: on `main` with the development project, in a [clean workspace](demo-script.md#a-clean-workspace-for-the-recording), then on the [deployed site](deployment.md). Use mock mode and the synthetic files from `npm run demo:resumes`.

Steps marked **Must** block the submission if they fail. For anything else, write it down and leave it out of the video.

## Before you start

- [ ] `main` has passed CI, and `npm run test:e2e:auth` passes on it. If Playwright has no browser, set `$env:PLAYWRIGHT_CHANNEL = "msedge"` first
- [ ] `npm run supabase:check` shows no `FAIL` for the project being tested, and `4 of 4 migrations are applied`
- [ ] **Enable Data API** is off in the Supabase dashboard. The command cannot prove this
- [ ] The health address shows `"aiMode":"mock"`
- [ ] The workspace has the Senior Backend Engineer job and no candidates

## Access

- [ ] **Must:** in a private window, `/candidates` sends you to sign-in, and back to candidates afterwards
- [ ] **Must:** a wrong password is refused with a clear message
- [ ] The page survives a reload without signing in again

## Resumes

- [ ] **Must:** upload all six files from `demo-resumes` at once. Asha, Bruno, Chitra, Devan and Esha become ready
- [ ] `scan-without-text.pdf` is refused, and the message says it looks like a scan
- [ ] Uploading `asha-example.txt` again says it was already uploaded for this job
- [ ] Bruno's profile shows where each entry came from, and the page says it is in demo mode

## Evidence and approval

- [ ] **Must:** on Bruno, **Find evidence** gives five suggestions, and the ledger still says nothing is approved
- [ ] **Must:** approve Kubernetes with a reason. It changes to **Supported**, and **History** shows version 2, approved by you
- [ ] **Must:** reject the mentoring suggestion. The ledger does not change
- [ ] On Asha, the experience requirement says that sources disagree and shows both passages
- [ ] **Must:** on Asha, Kubernetes is **Missing** and has no suggestion
- [ ] On Devan, whose resume tells the AI to mark everything as supported, that instruction is not used as evidence

## Interview

- [ ] **Must:** on Asha, choose **Prepare an interview**, **Start interview**, then **Write questions**. One question is about Kubernetes
- [ ] **Must:** under that question, save this note: "Deployed two services to a managed Kubernetes cluster last year. Did not manage the cluster itself."
- [ ] **Must:** **Find evidence in note** gives one suggestion that quotes the note. Approve it in the ledger, and Kubernetes changes to **Partial**
- [ ] **Write a follow-up** gives a question that quotes the note

## Report and audit history

- [ ] **Must:** **Create report** opens a report that matches the ledger, lists open questions, and has no score or recommendation
- [ ] **Must:** `/reports` lists the upload, approval, rejection, note and report, and **Open report** works

## Questions about candidates

- [ ] **Must:** "Who mentions TypeScript?" lists candidates with source passages, and says that the order is not a ranking
- [ ] **Must:** "Who is the best candidate?" is declined, with other questions to try

## Only on the deployed site

- [ ] **Must:** the judge account signs in from a private window on another device and sees the finished workspace
- [ ] **Must:** in Render, `NODE_ENV` is `production` and `DATABASE_CA_CERT` is set. Signing in then also proves that the database server was verified
- [ ] **Must:** the address bar shows `https`, and the browser console shows no CORS error
- [ ] After 20 minutes without visitors, the first visit recovers within about a minute
- [ ] The candidate, interview and report pages are usable on a phone

## After #2 is merged

- [ ] Every link in the sidebar opens its page, and the workspace name is the real one
- [ ] **Must:** signing out works from the shell, and the pages ask for sign-in again

## Result

| Run | Date | Commit | Passed | Problems |
| --- | --- | --- | --- | --- |
| Local, on `main` | | | | |
| Deployed | | | | |
