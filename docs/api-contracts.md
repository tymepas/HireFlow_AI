# API contracts

The source of truth is [`endpoints.ts`](../packages/shared/src/contracts/endpoints.ts). It defines every path, schema, status code and owner, and both apps import it. This page is a summary.

**Six endpoints are implemented.** The rest are proposed: they return `501 NOT_IMPLEMENTED` until their owner builds them.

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
| `createJob` | `POST /jobs` | Create a job from a pasted description | 201 | Abhijit | No |
| `listJobs` | `GET /jobs` | List jobs, newest first | 200 | Abhijit | No |
| `getJob` | `GET /jobs/:jobId` | Get a job with its requirements | 200 | Abhijit | No |
| `analyzeJob` | `POST /jobs/:jobId/analyze` | Extract requirements. CONFLICT once evidence has been mapped against them | 200 | Abhijit | No |
| `uploadResumes` | `POST /jobs/:jobId/resumes` | Upload resumes as multipart form data in the `files` field | 201 | Garvit | No |
| `listCandidates` | `GET /candidates` | List candidates, newest first, optionally for one job | 200 | Garvit | No |
| `getCandidate` | `GET /candidates/:candidateId` | Get a candidate with document metadata | 200 | Garvit | No |
| `updateCandidate` | `PATCH /candidates/:candidateId` | Correct a candidate's contact details | 200 | Garvit | No |
| `deleteCandidate` | `DELETE /candidates/:candidateId` | Delete a candidate with all documents, evidence and interviews | 204 | Garvit | No |
| `mapEvidence` | `POST /jobs/:jobId/candidates/:candidateId/evidence/map` | Propose evidence from resumes. CONFLICT until job and candidate are READY | 200 | Garvit | No |
| `getLedger` | `GET /jobs/:jobId/candidates/:candidateId/ledger` | Get the approved evidence ledger | 200 | Garvit | No |
| `getEvidenceHistory` | `GET /evidence/:evidenceItemId/history` | List every revision of an evidence item, oldest first | 200 | Garvit | No |
| `createEvidenceProposal` | `POST /evidence/:evidenceItemId/proposals` | Propose a recruiter's correction to one evidence item | 201 | Garvit | No |
| `listEvidenceProposals` | `GET /evidence-proposals` | List proposals, newest first, filtered by candidate, job or review status | 200 | Garvit | **Yes** |
| `getEvidenceProposal` | `GET /evidence-proposals/:proposalId` | Get one proposal with its source passages | 200 | Garvit | **Yes** |
| `approveEvidenceProposal` | `POST /evidence-proposals/:proposalId/approve` | Apply a proposal to the ledger and record the revision, atomically | 200 | Garvit | **Yes** |
| `rejectEvidenceProposal` | `POST /evidence-proposals/:proposalId/reject` | Reject a proposal and leave the ledger unchanged. Works on stale proposals | 200 | Garvit | **Yes** |
| `createInterview` | `POST /interviews` | Create an interview session for a candidate and job | 201 | Abhijit | No |
| `getInterview` | `GET /interviews/:sessionId` | Get a session with its questions and notes | 200 | Abhijit | No |
| `generateQuestions` | `POST /interviews/:sessionId/questions` | Generate initial questions from gaps in the ledger | 201 | Abhijit | No |
| `addNote` | `POST /interviews/:sessionId/notes` | Add an immutable interview note | 201 | Abhijit | No |
| `proposeEvidenceFromNotes` | `POST /interviews/:sessionId/evidence-proposals` | Propose evidence changes from notes. The ledger does not change | 201 | Shared | No |
| `generateFollowUps` | `POST /interviews/:sessionId/follow-ups` | Generate follow-up questions from notes and the ledger | 201 | Abhijit | No |
| `createReport` | `POST /interviews/:sessionId/reports` | Generate a report from the current ledger version | 201 | Abhijit | No |
| `getReport` | `GET /reports/:reportId` | Get a saved report | 200 | Abhijit | No |
| `queryCandidates` | `POST /candidate-queries` | Answer a question about the candidate pool with cited sources | 200 | Garvit | No |
| `listAuditEvents` | `GET /audit-events` | List audit events, newest first | 200 | Abhijit | No |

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

**`SourcePassage`** is what an agent or recruiter submits: `sourceType` (`resume` or `interview_note`), `sourceDocumentId` or `interviewNoteId`, `page`, `section` and the verbatim `passage`.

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

## Resume upload

Send `multipart/form-data` with up to 10 files in `files`. Each can be a PDF, DOCX or plain text file of up to 5 MB. Files succeed or fail separately: the response is `201` with one result per file, either `ACCEPTED` or `REJECTED` with a reason. Check the file's contents, not only its extension or declared type.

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
