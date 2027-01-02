# Architecture

## System

```mermaid
flowchart LR
  R[Recruiter] --> W["Web app<br/>Next.js on Vercel"]
  W -->|"Sign in"| U["Supabase Auth"]
  W -->|"REST /api/v1<br/>with access token"| A["API<br/>Express on Render"]
  U -.->|"public signing keys"| A
  A --> O[Orchestrator]
  O --> P{AI_MODE}
  P -->|mock| M[Fixed synthetic output]
  P -->|live| C[Anthropic API]
  A --> D[("PostgreSQL<br/>Supabase")]
  A --> S[("Private file storage<br/>Supabase")]
  X["@hireflow/shared<br/>schemas and contracts"] -.-> W
  X -.-> A
```

Only the API holds secret credentials. The browser talks to Supabase for sign-in only, with a public key. All data goes through the API, which verifies the token and workspace membership on every request. See [auth.md](auth.md). A Supabase development project is in use. The live model has been used only in a small [evaluation](ai-evaluation.md). Hosting is not set up yet.

## The evidence ledger

The ledger holds one item per job requirement for a candidate. It contains only evidence that a person has approved.

An item has one of four states. They describe the sources, not the person.

| State | Meaning |
| --- | --- |
| `supported` | The sources directly support the requirement |
| `partial` | The sources support part of it |
| `unclear` | The sources mention it, but not clearly enough to interpret |
| `missing` | No evidence yet. **This does not mean the candidate lacks the ability** |

A conflict is separate from the state. When sources disagree, `hasConflict` is true, `conflictExplanation` says how, and at least two passages are cited.

### Every change is a proposal

```mermaid
flowchart LR
  A[Resume or interview note] --> B[Agent drafts]
  B --> C{"Is each passage<br/>in the source?"}
  C -->|no| X[Discarded]
  C -->|yes| D[Proposal: proposed]
  D --> E{A person reviews}
  E -->|approve| F["Ledger item, history,<br/>version and audit event<br/>saved together"]
  E -->|reject| G[Ledger unchanged]
```

- A new ledger starts with every item `missing`. The first resume mapping also creates proposals, so there is no path that skips review.
- A recruiter's own correction uses the same path.
- A proposal can be reviewed once. A second attempt returns `PROPOSAL_ALREADY_REVIEWED`.
- A proposal is stale when **its own item** has changed since it was made. Approving it returns `PROPOSAL_STALE`, and it can still be rejected. Approving one item does not make proposals for other items stale, so several proposals from one interview can be approved in turn. Each proposal also records the ledger version it was based on.
- The reviewer is always the verified signed-in user, who must be a member of the workspace.
- History is append-only. Each revision names its proposal and approver.

PostgreSQL enforces these rules too. A trigger rejects any ledger change that does not match an approved proposal, so a mistake in application code cannot bypass review.

## From resume to evidence

```mermaid
flowchart TD
  U[Upload] --> V{"Real PDF, DOCX or TXT<br/>with readable text?"}
  V -->|no| E[Rejected with a reason]
  V -->|yes| S["Private storage,<br/>candidate and empty ledger"]
  S --> R[Resume Intelligence]
  R --> G["Keep only entries whose<br/>quotes are in the resume"]
  G --> P[Profile]
  P --> M[Evidence Mapping]
  M --> C{"Every quote in<br/>the resume?"}
  C -->|no| X[Suggestion discarded]
  C -->|yes| Q[Proposals for review]
```

Upload, reading and mapping are separate requests. A slow or failed model call never loses a file, and each step can be repeated safely:

- A file that cannot be saved leaves nothing behind in storage or the database. Neither does an upload that is cut short.
- PDF and Word files are read in a separate process with little memory. See the [upload limits](upload-limits.md).
- The same file is not added twice. Uploaded for another job, it reuses the candidate.
- A failed or abandoned reading can be started again. Two at once cannot run.
- Mapping again does not repeat a suggestion that is approved, waiting or rejected, unless the evidence has changed since.

Quotes are never taken from the model. The API finds them in the stored text and saves the document's own words, with the page for a PDF, or the section and paragraph or line for other formats. A suggestion with any quote that cannot be found is discarded.

## Candidate pool questions

```mermaid
flowchart LR
  Q[Question] --> G{"Ranking, hiring decision<br/>or personal characteristic?"}
  G -->|yes| D[Declined, with alternatives]
  G -->|no| I["Turned into a search:<br/>a kind, topics and states"]
  I --> L["Read-only lookup in<br/>resumes and approved evidence"]
  L --> A["Answer built by code,<br/>with sources and limits"]
```

A model never answers a question and never sees a candidate. In live mode it would only turn the question into a small, validated search plan, which has no field for SQL, names, claims or sources. In mock mode, keyword rules do this. Every word of an answer comes from fixed text or from stored, source-backed evidence.

Questions **fail closed**. Code checks each one before and after any model sees it:

1. Rankings, hiring decisions and personal characteristics are declined. **A job's requirements never change this.** "Indian GST filing" can be searched for as a whole, because it is work, but "Indian" cannot, even when a requirement contains it.
2. Every word must be question wording, a supported status, or a term from the job's approved requirements or a list of common skills and kinds of work. Only a `READY` job has approved requirements. Otherwise nothing is searched, and the answer names the word. So "Who speaks Hindi?" finds nothing, although no pattern mentions it.
3. A word that says what people are or have must be a common skill or kind of work: "Who is X?", "Is anyone X?", "X candidates", "people from X", "Who has X?". A requirement is not enough. This catches identity words that no list has. "Who has X experience?" and "Who mentions X?" are about work.
4. Words such as "not", "except" and "only" are never a topic, because ignoring them would reverse the question.
5. The plan may hold at most three topics, all of them from the question. It has no field for a count, a score or an order.

These lists will never be complete. One gap is known: an unlisted identity word can still be searched for as "Who mentions X?" when a requirement contains it.

**Combining:** "A and B" needs something for both, and "A or B" for one of them. "&" and "+" between topics mean "and", and "any of A, B and C" means "or". This is the same for topics and for evidence states. Questions with two meanings are not answered:

- "A and B or C", "A, B" and "A/B". Terms such as "CI/CD" and "C++" are one topic.
- "supported A and missing B", and "mentions A and has no approved evidence for B". A search has one status, and it is about every topic in the question.

**What counts as a match:**

- An approved entry needs a source passage. Without one it is only a status, and appears only when the question asks for that status.
- A resume line that denies the skill is not a match. The answer says how many candidates were left out for this reason.
- "Learning Kubernetes" is a match, but the finding says that it is limited.
- "Excel" and "Go" count only where the tool is meant.

**Limits:** the first 200 candidates by name are searched and 50 matches are shown. When there are more, the answer itself says so. Unread resumes are always counted in the whole pool.

**Contact details** are left out of names, summaries and passages: email addresses, also as "asha [at] example [dot] com", phone numbers in any digits and with any separator, and LinkedIn profiles. "Kubernetes @ Spotify, 2019-2023" and "@angular/core" stay.

When a cited passage has contact details in it, only the parts with the evidence are shown. Each part is word for word in its source and must say the same as in the whole passage, because "Kubernetes" cut out of "No experience with <address> Kubernetes" would claim the opposite. If no part qualifies, the entry is left out and the answer says so.

The cost is that a real skill is not searchable when it is neither in the job's requirements nor on the list. Add it to the requirements, or to `queries/vocabulary.ts`.

The response has no place for a score or a recommendation either, and matches are always alphabetical.

## AI design

| Agent | Input | Output | Owner |
| --- | --- | --- | --- |
| JD Analyzer | Job description | Requirements with source excerpts | Abhijit |
| Resume Intelligence | Resume text | Structured profile with passages | Garvit |
| Evidence Mapping | Requirements, resumes, notes, current ledger | Evidence drafts, which become proposals | Garvit |
| Interview Intelligence | Requirements, approved ledger, resumes, notes | Initial or follow-up questions | Garvit |

Each agent is one model call with a strict Zod output schema. TypeScript controls the order of steps. There is no agent framework.

A small helper, `candidate-query`, interprets pool questions. It is not counted among the four, because it never handles evidence.

Every agent has a prompt, and a mock that applies word rules to the real input. The prompts of the JD Analyzer, Interview Intelligence and the question helper have not been tried on the live model. In live mode the orchestrator refuses to run an agent whose prompt has not been written. Every result carries `meta.mode`, and the ledger says when suggestions come from the mock.

The mock rules look at the sentence around a skill, not only its name. They prefer to claim too little:

| The resume says | Profile | Evidence |
| --- | --- | --- |
| "Ran Kubernetes in production" | Skill | Supported or partial |
| "Familiar with Kubernetes", "Assisted with Kubernetes" | Skill, with the quote | Unclear |
| "Learning Kubernetes", "Interested in Kubernetes" | Not a skill | Unclear |
| "No Kubernetes experience", "Kubernetes: 0 years", "Kubernetes: N/A", or an item under "Skills I do not have:" | Not a skill | Unclear, and the summary says that it was denied |
| One passage claims it and another denies it | Skill, with the quote | Unclear, with a conflict |
| "Excel at teamwork", "Spring 2021", "go live" | Not a skill | None |

They cover common English wordings, not every one. A person still reviews each suggestion next to its quote.

`ANTHROPIC_MODEL` has no default. Pick a current model and check it with a small live test before relying on it. Models differ in which request options they accept.

## Security boundaries

| Risk | Safeguard | State |
| --- | --- | --- |
| Instructions hidden in a resume | Untrusted text is wrapped in random tags, and the rules sit in the system prompt | Used by both resume agents. Text that addresses an AI tool is also refused as evidence. Not yet tested on a live model |
| Invented evidence | Every quote is looked up in the stored text before it is saved. Foreign keys and a trigger reject unknown references | Working |
| AI changing the ledger | Proposals, approval by a verified member and database triggers | Working |
| Forged or stolen identity | Signature, issuer, audience and expiry checks on every token. The reviewer never comes from the request | Working. A stolen token works until it expires |
| Hiring recommendations | Strict schemas reject score, rank and decision fields | Working |
| One workspace reading another's data | Membership check on every request, and composite foreign keys. Every query must filter by `workspaceId` | Working for the endpoints that exist |
| Supabase's public REST API | It should be off. Row level security is on for every table, with no policies, and a migration closes Prisma's history table | All three are in place in the development project. Production is not set up yet |
| Secrets in the browser or Git | Keys exist only in the API. The web build stops if a public variable holds a Supabase secret key. `.gitignore` covers environment files | Working |
| Personal data in logs | Logs hold IDs, route patterns and status codes. Unexpected error messages are left out | Working |
| Large or malformed requests | 256 KB JSON limit and contract validation | Working |
| Harmful or misleading files | 5 MB limit, types checked by content, limits on pages, text and decompressed size, generated storage paths | Working. Files are not scanned for malware |

## Known limitations

- Signing out does not cancel an access token that was already issued. It lasts up to an hour. Removing workspace membership works at once.
- Connections to a remote database are always encrypted. The server's identity is always checked too, unless `NODE_ENV` is `development` or `test` and `DATABASE_CA_CERT` is not set. A missing `NODE_ENV` counts as production. The API, the scripts and the Prisma CLI share these rules, in `apps/api/src/config/database-connection.ts`.
- **Distance to the database matters.** Each request makes several database calls in a row. The development project is in Sydney, about 230 ms per call from India, so mapping takes 3 to 5 seconds even in mock mode. Host the API in the same region as its database.
- There is no rate limiting. Add it before a public deployment in live mode, because each call costs money.
- Scanned PDFs without a text layer are rejected. Reading them needs OCR, which is not planned.
- Text from PDFs with columns or tables can come out in the wrong order, which makes quotes harder to match.
- Reading a very complex file blocks the API until it finishes. The size and page limits keep this short.
- If the API stops between storing a file and saving its record, the private file is left without an owner.
- Deleting a candidate must also delete their files from storage. The database cascade does not do that, so always use the delete endpoint, never SQL.
- The full text of the official problem statement is not in this repository. Only its title is, in the README.
