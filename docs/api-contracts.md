# API contracts

The source of truth is [`endpoints.ts`](../packages/shared/src/contracts/endpoints.ts). It defines every path, schema, status code and owner, and both apps import it. This page is a summary.

**28 of 31 endpoints are implemented.** The rest are proposed: they return `501 NOT_IMPLEMENTED` until their owner builds them.

## Conventions

- The base path is `/api/v1`. Bodies are JSON, except resume upload.
- Every endpoint except health needs `Authorization: Bearer <access token>`, from Supabase sign-in.
- Every endpoint except health and `/me` also needs an `x-workspace-id` header with a UUID. It selects a workspace and proves nothing: the API checks membership each time. See [auth.md](auth.md).
- `x-request-id` is returned on every response. Send your own (8 to 128 letters, digits, `-` or `_`) to trace a call.
- IDs are UUIDs. Times are ISO 8601 in UTC.
- Unknown fields in a request body are rejected.
- Lists take `limit` (1 to 100, default 25) and `cursor`, and return `{ items, nextCursor }`. `nextCursor` is null on the last page.

## Endpoints

| Contract | Endpoint | Purpose | Success | Owner | Implemented |
| --- | --- | --- | --- | --- | --- |
| `getHealth` | `GET /health` | Report that the API process is running | 200 | Shared | **Yes** |
| `getCurrentUser` | `GET /me` | Get the signed-in user and their workspaces | 200 | Shared | **Yes** |
| `createJob` | `POST /jobs` | Create a job from a pasted description | 201 | Abhijit | **Yes** |
| `listJobs` | `GET /jobs` | List jobs, newest first | 200 | Abhijit | **Yes** |
| `getJob` | `GET /jobs/:jobId` | Get a job with its requirements | 200 | Abhijit | **Yes** |
| `analyzeJob` | `POST /jobs/:jobId/analyze` | Extract requirements for approval. CONFLICT while an analysis runs, and once the job has requirements, unless they are unapproved, unused, `replaceUnapproved` is set and `requirementIds` names exactly them | 200 | Abhijit | **Yes** |
| `approveRequirements` | `POST /jobs/:jobId/requirements/approve` | Approve a draft's requirements, with a recruiter's corrections, and make the job READY. CONFLICT when they are not the ones the job has now, or are already approved | 200 | Abhijit | **Yes**, needs the fourth migration |
| `uploadResumes` | `POST /jobs/:jobId/resumes` | Upload resumes as multipart form data in the `files` field | 201 | Garvit | **Yes** |
| `listCandidates` | `GET /candidates` | List candidates, newest first, optionally for one job | 200 | Garvit | **Yes** |
| `getCandidate` | `GET /candidates/:candidateId` | Get a candidate with document metadata | 200 | Garvit | **Yes** |
| `updateCandidate` | `PATCH /candidates/:candidateId` | Correct a candidate's contact details | 200 | Garvit | No |
| `processCandidate` | `POST /candidates/:candidateId/process` | Extract the profile. Safe to repeat. CONFLICT while another run is active | 200 | Garvit | **Yes** |
| `deleteCandidate` | `DELETE /candidates/:candidateId` | Delete a candidate with all documents, evidence and interviews | 204 | Garvit | **Yes** |
| `mapEvidence` | `POST /jobs/:jobId/candidates/:candidateId/evidence/map` | Propose evidence from resumes. CONFLICT until job and candidate are READY | 200 | Garvit | **Yes** |
| `getLedger` | `GET /jobs/:jobId/candidates/:candidateId/ledger` | Get the approved evidence ledger | 200 | Garvit | **Yes** |
| `getEvidenceHistory` | `GET /evidence/:evidenceItemId/history` | List every revision of an evidence item, oldest first | 200 | Garvit | **Yes** |
| `createEvidenceProposal` | `POST /evidence/:evidenceItemId/proposals` | Propose a recruiter's correction to one evidence item | 201 | Garvit | No |
| `listEvidenceProposals` | `GET /evidence-proposals` | List proposals, newest first, filtered by candidate, job or review status | 200 | Garvit | **Yes** |
| `getEvidenceProposal` | `GET /evidence-proposals/:proposalId` | Get one proposal with its source passages | 200 | Garvit | **Yes** |
| `approveEvidenceProposal` | `POST /evidence-proposals/:proposalId/approve` | Apply a proposal to the ledger and record the revision, atomically | 200 | Garvit | **Yes** |
| `rejectEvidenceProposal` | `POST /evidence-proposals/:proposalId/reject` | Reject a proposal and leave the ledger unchanged. Works on stale proposals | 200 | Garvit | **Yes** |
| `listInterviews` | `GET /interviews` | List interview sessions, newest first, filtered by candidate or job | 200 | Garvit | **Yes** |
| `createInterview` | `POST /interviews` | Create an interview session. CONFLICT until the job is READY | 201 | Garvit | **Yes** |
| `getInterview` | `GET /interviews/:sessionId` | Get a session with its questions, notes and reports | 200 | Garvit | **Yes** |
| `generateQuestions` | `POST /interviews/:sessionId/questions` | Generate initial questions from gaps. CONFLICT when every gap has one | 201 | Garvit | **Yes** |
| `addNote` | `POST /interviews/:sessionId/notes` | Add an immutable interview note | 201 | Garvit | **Yes** |
| `proposeEvidenceFromNotes` | `POST /interviews/:sessionId/evidence-proposals` | Propose evidence changes from notes. The ledger does not change | 201 | Garvit | **Yes** |
| `generateFollowUps` | `POST /interviews/:sessionId/follow-ups` | Generate follow-up questions from notes and the ledger | 201 | Garvit | **Yes** |
| `createReport` | `POST /interviews/:sessionId/reports` | Save a report of the approved evidence. No model is used | 201 | Garvit | **Yes** |
| `getReport` | `GET /reports/:reportId` | Get a saved report | 200 | Garvit | **Yes** |
| `queryCandidates` | `POST /candidate-queries` | Answer a question about the candidate pool with cited sources | 200 | Garvit | **Yes** |
| `listAuditEvents` | `GET /audit-events` | List audit events, newest first | 200 | Garvit | **Yes** |

## Errors

Every error has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request is not valid",
    "requestId": "5f0c6d0e-7a53-4a4e-9a51-0f6f0d1f6f11",
    "details": [{ "path": "body.title", "message": "Too small: expected string to have >=1 characters" }]
  }
}
```

| Code | Status | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | The input does not match the contract. See `details` |
| `WORKSPACE_REQUIRED` | 400 | The workspace header is missing or not a UUID |
| `UNAUTHENTICATED` | 401 | No access token, or one that is not valid |
| `FORBIDDEN` | 403 | The user is not a member of this workspace |
| `NOT_FOUND` | 404 | No such route, or no such record in this workspace |
| `CONFLICT` | 409 | The record is not in a state that allows this |
| `PROPOSAL_ALREADY_REVIEWED` | 409 | Someone already approved or rejected the proposal |
| `PROPOSAL_STALE` | 409 | The evidence changed after the proposal was made |
| `PAYLOAD_TOO_LARGE` | 413 | The body or file is too large |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | The file type or encoding is not accepted |
| `INTERNAL_ERROR` | 500 | Unexpected failure. Find it in the logs by `requestId` |
| `NOT_IMPLEMENTED` | 501 | Planned but not built |
| `AI_INVALID_OUTPUT` | 502 | The model's answer was incomplete or failed validation |
| `AI_UNAVAILABLE` | 503 | The AI service could not be reached |
| `AUTH_UNAVAILABLE` | 503 | Access tokens cannot be checked right now |
| `NOT_CONFIGURED` | 503 | The server has no Supabase or database settings |

## Evidence types

Both developers depend on these. They are defined in `evidence.ts`, `source.ts` and `proposal.ts` in `packages/shared/src/schemas`.

**`EvidenceItem`** is the approved evidence for one requirement: `state`, `summary`, `hasConflict`, `conflictExplanation`, `sources`, `revision`, `origin`, and the ledger, candidate and requirement IDs.

**`SourcePassage`** is a quote with its location: `sourceType` (`resume` or `interview_note`), `sourceDocumentId` or `interviewNoteId`, `page`, `section` and the verbatim `passage`. The API sets the location from the document. `page` is null unless the source is a PDF, and `section` then also names the paragraph or line, such as `Experience, paragraph 6`.

**`SourceReference`** is a verified passage with its own `id`, `candidateId` and `requirementId`. Only the API creates these.

**`EvidenceChangeProposal`**:

| Field | Meaning |
| --- | --- |
| `existingState` | The approved state when the proposal was made |
| `proposed` | The suggested state, summary, conflict details and source references |
| `baseRevision`, `baseLedgerVersion` | The versions the proposal was based on |
| `reason`, `origin`, `proposedAt` | Why, from where and when |
| `reviewStatus` | `proposed`, `approved` or `rejected`. Separate from the evidence state |
| `reviewerId`, `reviewedAt`, `reviewerExplanation` | Null while open. The explanation is always optional |

## Reviewing a proposal

Approve and reject take `{ "explanation": "..." }`, or an empty object. There is no reviewer field: sending one is a validation error, because the reviewer is the signed-in user.

Approve returns the proposal, the updated item and the new `ledgerVersion`. Reject returns the proposal. Use `isProposalStale(proposal, item)` to warn before the recruiter clicks approve.

## Creating a job

`createJob` takes a `title` (up to 200 characters), a `description` (up to 50,000), and an optional `department` and `location` (up to 120 each, null when left out). Text is trimmed. An empty or blank `department` or `location` is refused with `400 VALIDATION_ERROR`: leave the field out or send `null` instead. Text made only of characters that cannot be seen, such as zero-width spaces, soft hyphens or Hangul fillers, is refused in every field, and so are a NUL character and half of a surrogate pair, such as a cut-off emoji. Inside visible text, invisible characters stay, because some scripts and emoji need them.

The response is the job itself, with the status `DRAFT` and no requirements. There is no workspace or status field: sending one is a validation error. Two identical requests create two jobs, unless they have the same `idempotencyKey`.

**Send an `idempotencyKey`,** a UUID of your own, so that a request without an answer can be repeated safely. The same user sending the same key and details in the same workspace gets the job that already exists, as it is now, and no second audit event. The same key with other details is `409 CONFLICT`. Use a new key for a new job, also when its details are the same. The key needs no column: the API derives the job's ID from it. It therefore works for as long as the job exists.

## Resume upload

Send `multipart/form-data` with up to 10 files in `files`, each up to 5 MB. The type is decided by the contents and must match the extension. Files succeed or fail separately: the response is `201` with one result per file, in order. A request that is malformed or cut short is refused as a whole with `400 VALIDATION_ERROR`, and nothing from it is saved. See the [limits](upload-limits.md).

**Only a `READY` job with at least one requirement takes resumes.** For any other the answer is `409 CONFLICT`, before a file is stored. The job is checked again, under a lock, in the transaction that saves each file and its ledger, so a job that changes or is deleted during the upload ends it with `409` or `404`. That file leaves nothing behind, and files saved before it stay.

| Reason | Meaning |
| --- | --- |
| `UNSUPPORTED_TYPE` | Not a PDF, DOCX or UTF-8 text file, or the contents do not match the name |
| `TOO_LARGE` | Over 5 MB |
| `EMPTY` | No text |
| `CORRUPTED` | Damaged, or text that is not UTF-8 |
| `ENCRYPTED` | Password-protected, or an old `.doc` file |
| `NO_TEXT` | A scan without a text layer |
| `TOO_LONG` | Over 30 pages or 60,000 characters, or a PDF or Word file that is too complex to read safely |
| `DUPLICATE` | The same file is already there for this job |
| `STORAGE_FAILED` | Could not be saved. Nothing was kept, so try again |
| `BUSY` | The server could not read it now. Nothing was kept, so try again in a moment |

An accepted candidate has the status `PROCESSING` and no profile. Call `processCandidate` next. It is safe to repeat: a finished candidate is returned unchanged, a failed one is tried again, and `409 CONFLICT` means a run is already active.

## Evidence mapping

`analyzeJob` returns the job, its requirements and `discarded`: the number of requirements the AI returned that were not saved. Show that number, because the list may be incomplete. Only this answer has it, and `discardedSources`.

`discardedSources` holds the passages of the description that those requirements came from: `excerpt`, the description's own words and never the model's, `start`, its offset in `job.description`, and `truncated`. Each passage is there once, in the order of the description, with at most 500 characters and at most 40 of them. There can be fewer than `discarded`, because several can share a passage and some quote text that is not there. Never show them as requirements.

The body is optional. To replace requirements, send `{ "replaceUnapproved": true, "requirementIds": [...] }` with the IDs of all the requirements the page shows. If the job has others by then, for example because another tab analyzed it, the answer is `409 CONFLICT` and nothing changes: read the job again. `replaceUnapproved` without the IDs is still a valid request, but it never replaces anything.

`approveRequirements` takes `{ "requirements": [{ "id", "updatedAt" }], "removed": [{ "id", "updatedAt" }] }`, which together name every requirement the page shows. To correct one, add `label`, `category`, `importance` or `sourceExcerpt` to it. It returns the job and its requirements. After a `409 CONFLICT`, read the job again: it shows whether the list changed, the job is already approved, or evidence depends on something that was changed. A `VALIDATION_ERROR` names the requirement by its place in the request, such as `body.requirements.2.label`. See [the rules](job-requirements-contract.md#recording-the-approval).

`mapEvidence` needs a `READY` job and a `READY` candidate. It returns the unchanged ledger, every open proposal for it, and `discarded`: the number of suggestions dropped because a quote could not be used. Show that number, because it tells the recruiter that something was held back.

## Candidate pool questions

`queryCandidates` takes a `question` of up to 300 characters and an optional `jobId`. Without a job it searches the whole workspace.

| `outcome` | Meaning |
| --- | --- |
| `ANSWERED` | At least one candidate matches |
| `NO_MATCHES` | The search ran and found nothing |
| `NOT_UNDERSTOOD` | Nothing was searched, because some of the question is not supported. The answer names the words |
| `DECLINED` | It asked for a ranking, a hiring decision or a personal characteristic |

All four return `200`. Each match has one or more findings, and `basis` says where a finding comes from. **Always show it:**

| `basis` | Meaning | Sources |
| --- | --- | --- |
| `APPROVED_LEDGER` | A ledger entry, with its requirement, state and conflict flag | At least one, unless the state is `missing` or `unclear` |
| `RESUME` | The resume says so. Nobody has reviewed it | At least one |
| `NOT_READ` | The resume has not been read, so nothing is known | None |

**Only `READY` jobs count.** The requirements of any other job do not add words that a question may use, are not in `suggestedQuestions`, and have no ledger entries in an answer, also without a `jobId`. Resumes of its candidates can still be searched. When the question is about such a job, `limitations` says that its requirements were not used.

Waiting suggestions never appear as findings. `limitations` says how many there are, how many resumes could not be searched, and how many candidates only deny the topic. **Always show the limitations:** they also say when a match is unclear, when an entry has no source, and when a list is not complete. Matches are alphabetical. `interpretedBy` is `RULES` in mock mode and `MODEL` in live mode.

## Fixtures

`@hireflow/shared/fixtures` tells one synthetic story that passes every schema:

| Fixture | Stage |
| --- | --- |
| `jobDetailFixture`, `candidateDetailFixture` | Job analyzed, resume processed |
| `mapEvidenceFixture` | New ledger with four open proposals |
| `ledgerFixture` | After those four were approved. Covers every state and a conflict |
| `interviewDetailFixture`, `interviewProposalFixture` | Note taken, one open proposal |
| `ledgerAfterInterviewFixture`, `evidenceHistoryFixture` | After it was approved |
| `approvedProposalFixture`, `rejectedProposalFixture` | Reviewed proposals |
| `reportFixture`, `candidateQueryFixture`, `auditEventFixtures` | Report, pool query and audit history |
