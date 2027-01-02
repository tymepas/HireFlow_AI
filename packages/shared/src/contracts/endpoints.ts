import { z } from "zod";
import { AuditEntityTypeSchema, AuditEventSchema } from "../schemas/audit.js";
import { CurrentUserSchema } from "../schemas/auth.js";
import { CandidateSchema } from "../schemas/candidate.js";
import {
  boundedText,
  IdSchema,
  pageOf,
  PaginationQuerySchema,
  TimestampSchema,
} from "../schemas/common.js";
import {
  EvidenceDraftSchema,
  EvidenceItemSchema,
  EvidenceLedgerSchema,
  EvidenceRevisionSchema,
  EvidenceStateSchema,
} from "../schemas/evidence.js";
import {
  InterviewNoteSchema,
  InterviewQuestionSchema,
  InterviewSessionSchema,
} from "../schemas/interview.js";
import {
  JobRequirementSchema,
  JobSchema,
  RequirementCategorySchema,
  RequirementImportanceSchema,
} from "../schemas/job.js";
import { EvidenceChangeProposalSchema, ReviewStatusSchema } from "../schemas/proposal.js";
import { EvaluationReportSchema } from "../schemas/report.js";
import { SourceDocumentSchema, SourcePassageSchema } from "../schemas/source.js";
import { defineEndpoint } from "./define.js";

// --- Request and response bodies ------------------------------------------------

export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("hireflow-api"),
  aiMode: z.enum(["mock", "live"]),
  /** Whether a connection string is set. It does not prove the database is reachable. */
  databaseConfigured: z.boolean(),
  timestamp: z.iso.datetime(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/**
 * Half of a surrogate pair, such as a cut-off emoji. With the `u` flag, a whole pair is one
 * character and does not match. Like `!text.isWellFormed()`, which older browsers lack.
 */
const LONE_SURROGATE = /\p{Surrogate}/u;

/**
 * Refuses what PostgreSQL would not store as it is: it has no NUL character, and a lone
 * surrogate would silently become U+FFFD, so that a repeated request no longer matches.
 */
const jobText = (max: number) =>
  boundedText(max)
    .refine((text) => !text.includes("\0"), "Remove the NUL character (U+0000)")
    .refine((text) => !LONE_SURROGATE.test(text), "Remove the broken character (half of a surrogate pair)");

/**
 * Trimming keeps invisible characters, so text made only of them still looks empty. Besides
 * spaces and control characters, those are everything that Unicode says to ignore when it is
 * shown, such as the soft hyphen, zero-width and direction marks, variation selectors and the
 * Hangul fillers, and a few that it does not list: the annotation marks (U+FFF9 to U+FFFB),
 * the blank Braille pattern (U+2800) and the musical null notehead (U+1D159).
 */
const VISIBLE =
  /[^\s\p{Cc}\p{Default_Ignorable_Code_Point}\uFFF9-\uFFFB\u2800\u{1D159}]/u;
// Empty text is already reported by boundedText.
const looksFilledIn = (text: string) => text === "" || VISIBLE.test(text);

export const CreateJobRequestSchema = z.strictObject({
  title: jobText(200).refine(looksFilledIn, "Enter a title with visible text"),
  department: jobText(120)
    .refine(looksFilledIn, "Enter a department with visible text, or leave it out")
    .nullable()
    .default(null),
  location: jobText(120)
    .refine(looksFilledIn, "Enter a location with visible text, or leave it out")
    .nullable()
    .default(null),
  description: jobText(50_000).refine(looksFilledIn, "Enter a description with visible text"),
  /**
   * Makes it safe to repeat a request that got no answer. The same user sending the same key
   * and details again in the same workspace gets the job that the first request created. The
   * same key with other details is a CONFLICT. Without a key, every request creates a job.
   */
  idempotencyKey: IdSchema.optional(),
});
export type CreateJobRequest = z.infer<typeof CreateJobRequestSchema>;

export const JobDetailSchema = z.object({
  job: JobSchema,
  requirements: z.array(JobRequirementSchema),
});
export type JobDetail = z.infer<typeof JobDetailSchema>;

/** Far more than an analysis can save, because requirements can also be added to a job. */
const MAX_SHOWN_REQUIREMENTS = 500;

/** The body may be left out. */
export const AnalyzeJobRequestSchema = z.strictObject({
  /**
   * Allows the analysis to replace requirements that nobody has approved. Send it only when
   * the recruiter has seen them. Requirements that evidence or questions depend on are
   * never replaced.
   */
  replaceUnapproved: z.boolean().default(false),
  /**
   * The IDs of all requirements that the page shows, in any order. When the job has others
   * by the time the analysis starts, the answer is CONFLICT and nothing is replaced. Left
   * out, it means that the page shows none, as before a first analysis.
   */
  requirementIds: z.array(IdSchema).max(MAX_SHOWN_REQUIREMENTS).default([]),
});
/** What a client sends, where everything is optional. */
export type AnalyzeJobBody = z.input<typeof AnalyzeJobRequestSchema>;
export type AnalyzeJobRequest = z.infer<typeof AnalyzeJobRequestSchema>;

/** As many as an analysis can return, so that none is left out. */
export const MAX_DISCARDED_SOURCES = 40;
export const MAX_DISCARDED_EXCERPT = 500;

/** A passage of the job description that the AI based a discarded requirement on. */
export const DiscardedSourceSchema = z.object({
  /** The description's own words, unchanged. Never the model's. */
  excerpt: z.string().min(1).max(MAX_DISCARDED_EXCERPT),
  /** Where the excerpt starts in the job's `description`, in UTF-16 units like `slice`. */
  start: z.number().int().min(0),
  /** Whether the whole sentence or line is longer than the excerpt. */
  truncated: z.boolean(),
});
export type DiscardedSource = z.infer<typeof DiscardedSourceSchema>;

export const JobAnalysisResponseSchema = JobDetailSchema.extend({
  /**
   * Requirements that the AI returned and the API did not save, because the description
   * does not support them or their wording may not be used. Only this answer has the number.
   */
  discarded: z.number().int().min(0),
  /**
   * The passages those came from, each once, in the order of the description. There can be
   * fewer than `discarded`: several can share one, and some quote text that is not there.
   * One can also be the source of a requirement that was saved.
   */
  discardedSources: z.array(DiscardedSourceSchema).max(MAX_DISCARDED_SOURCES),
});
export type JobAnalysisResponse = z.infer<typeof JobAnalysisResponseSchema>;

/** A requirement as the page shows it. `updatedAt` proves that it has not changed since. */
const shownRequirement = { id: IdSchema, updatedAt: TimestampSchema };

/**
 * The recruiter's decision about every requirement that the page shows. Together,
 * `requirements` and `removed` must name exactly the ones the job has, as they are now.
 * Otherwise the answer is CONFLICT and nothing is saved.
 */
export const ApproveRequirementsRequestSchema = z
  .strictObject({
    /** The ones to approve. They keep their IDs. Send the other fields only to correct them. */
    requirements: z
      .array(
        z.strictObject({
          ...shownRequirement,
          /** Only words from the passage, or the answer is a VALIDATION_ERROR. */
          label: jobText(200).refine(looksFilledIn, "Enter a requirement with visible text").optional(),
          category: RequirementCategorySchema.optional(),
          importance: RequirementImportanceSchema.optional(),
          /** Copied from the job description. The API saves the whole sentence or line around it. */
          sourceExcerpt: jobText(2_000).optional(),
        }),
      )
      .min(1, "Keep at least one requirement")
      .max(MAX_SHOWN_REQUIREMENTS),
    /** The ones to delete. Refused when evidence or interview questions depend on them. */
    removed: z.array(z.strictObject(shownRequirement)).max(MAX_SHOWN_REQUIREMENTS).default([]),
  })
  .refine(
    ({ requirements, removed }) => {
      const ids = [...requirements, ...removed].map(({ id }) => id.toLowerCase());
      return new Set(ids).size === ids.length;
    },
    { message: "Name each requirement once" },
  );
/** What a client sends, where `removed` is optional. */
export type ApproveRequirementsBody = z.input<typeof ApproveRequirementsRequestSchema>;
export type ApproveRequirementsRequest = z.infer<typeof ApproveRequirementsRequestSchema>;

export const ResumeRejectionSchema = z.enum([
  /** Not a PDF, DOCX or plain text file, or its contents do not match its name. */
  "UNSUPPORTED_TYPE",
  "TOO_LARGE",
  "EMPTY",
  "CORRUPTED",
  /** Password-protected, or an old .doc file. */
  "ENCRYPTED",
  /** A scan or image without a text layer. */
  "NO_TEXT",
  /** More text or pages than a resume should have. */
  "TOO_LONG",
  /** This file was already uploaded for this job. */
  "DUPLICATE",
  /** The file is fine, but it could not be saved. Try again. */
  "STORAGE_FAILED",
  /** The file may be fine, but the server could not read it now. Try again. */
  "BUSY",
]);
export type ResumeRejection = z.infer<typeof ResumeRejectionSchema>;

/** Each file succeeds or fails independently. */
export const ResumeUploadResponseSchema = z.object({
  results: z.array(
    z.discriminatedUnion("outcome", [
      z.object({
        outcome: z.literal("ACCEPTED"),
        fileName: z.string(),
        candidate: CandidateSchema,
        document: SourceDocumentSchema,
      }),
      z.object({
        outcome: z.literal("REJECTED"),
        fileName: z.string(),
        reason: ResumeRejectionSchema,
      }),
    ]),
  ),
});
export type ResumeUploadResponse = z.infer<typeof ResumeUploadResponseSchema>;

export const CandidateDetailSchema = z.object({
  candidate: CandidateSchema,
  /** An UPLOADED or FAILED document can be processed, and a READY one is done. */
  documents: z.array(SourceDocumentSchema),
  /** The jobs this candidate has an evidence ledger for. */
  jobs: z.array(z.object({ jobId: IdSchema, title: z.string() })),
});
export type CandidateDetail = z.infer<typeof CandidateDetailSchema>;

export const UpdateCandidateRequestSchema = z
  .strictObject({
    displayName: boundedText(200).optional(),
    email: z.email().nullable().optional(),
    phone: boundedText(40).nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Provide at least one field to update",
  });
export type UpdateCandidateRequest = z.infer<typeof UpdateCandidateRequestSchema>;

/** A recruiter's own correction. It goes through the same review as an AI proposal. */
export const CreateProposalRequestSchema = EvidenceDraftSchema.safeExtend({
  /** The item revision the client last read. A mismatch returns 409 CONFLICT. */
  expectedRevision: z.number().int().positive(),
});
export type CreateProposalRequest = z.infer<typeof CreateProposalRequestSchema>;

/** There is no reviewer field on purpose: the reviewer is the signed-in user. */
export const ReviewProposalRequestSchema = z.strictObject({
  explanation: boundedText(1_000).nullable().default(null),
});
export type ReviewProposalRequest = z.infer<typeof ReviewProposalRequestSchema>;

export const ApproveProposalResponseSchema = z.object({
  proposal: EvidenceChangeProposalSchema,
  item: EvidenceItemSchema,
  ledgerVersion: z.number().int().positive(),
});
export type ApproveProposalResponse = z.infer<typeof ApproveProposalResponseSchema>;

export const CreateInterviewRequestSchema = z.strictObject({
  jobId: IdSchema,
  candidateId: IdSchema,
  title: boundedText(200),
});
export type CreateInterviewRequest = z.infer<typeof CreateInterviewRequestSchema>;

const interviewNames = { candidateName: z.string(), jobTitle: z.string() };

/** A session in a list, with the names a person needs to recognize it. */
export const InterviewListItemSchema = InterviewSessionSchema.extend(interviewNames);
export type InterviewListItem = z.infer<typeof InterviewListItemSchema>;

export const InterviewDetailSchema = z.object({
  session: InterviewSessionSchema,
  ...interviewNames,
  questions: z.array(InterviewQuestionSchema),
  notes: z.array(InterviewNoteSchema),
  /** Newest first. Each report keeps the evidence as it was when it was made. */
  reports: z.array(
    z.object({ id: IdSchema, ledgerVersion: z.number().int(), createdAt: TimestampSchema }),
  ),
});
export type InterviewDetail = z.infer<typeof InterviewDetailSchema>;

export const GenerateQuestionsRequestSchema = z.strictObject({
  count: z.number().int().min(1).max(15).default(6),
});
export type GenerateQuestionsRequest = z.infer<typeof GenerateQuestionsRequestSchema>;

export const CreateNoteRequestSchema = z.strictObject({
  questionId: IdSchema.nullable().default(null),
  text: boundedText(10_000),
});
export type CreateNoteRequest = z.infer<typeof CreateNoteRequestSchema>;

/** Used to turn notes into evidence proposals and to generate follow-ups. */
export const NoteSelectionRequestSchema = z.strictObject({
  noteIds: z.array(IdSchema).min(1).max(20),
});
export type NoteSelectionRequest = z.infer<typeof NoteSelectionRequestSchema>;

export const ProposalListSchema = z.object({ proposals: z.array(EvidenceChangeProposalSchema) });
export type ProposalList = z.infer<typeof ProposalListSchema>;

/** The ledger is returned unchanged: mapping only creates proposals. */
export const MapEvidenceResponseSchema = z.object({
  ledger: EvidenceLedgerSchema,
  /** Every open proposal for this ledger, including those from earlier runs. */
  ...ProposalListSchema.shape,
  /** Suggestions dropped because a quoted passage was not in the documents. */
  discarded: z.number().int().min(0),
});
export type MapEvidenceResponse = z.infer<typeof MapEvidenceResponseSchema>;

/** Suggestions from interview notes. The ledger does not change. */
export const NoteEvidenceResponseSchema = z.object({
  /** Every open proposal that quotes one of the selected notes. */
  ...ProposalListSchema.shape,
  /** Suggestions dropped because a quoted passage was not in the sources. */
  discarded: z.number().int().min(0),
});
export type NoteEvidenceResponse = z.infer<typeof NoteEvidenceResponseSchema>;

/** Only the questions that this request added. */
export const QuestionListSchema = z.object({
  questions: z.array(InterviewQuestionSchema),
  /** Questions dropped because they broke a rule, such as asking about private life. */
  discarded: z.number().int().min(0),
});
export type QuestionList = z.infer<typeof QuestionListSchema>;

export const CandidateQueryRequestSchema = z.strictObject({
  question: boundedText(300),
  /** Limits the search to candidates and evidence for one job. */
  jobId: IdSchema.nullable().default(null),
});
export type CandidateQueryRequest = z.infer<typeof CandidateQueryRequestSchema>;

/** Where a statement comes from. Show it with every finding. */
export const FindingBasisSchema = z.enum([
  /** A person approved this ledger entry. It may be partial, unclear or missing. */
  "APPROVED_LEDGER",
  /** The resume says so. Nobody has reviewed it. */
  "RESUME",
  /** The resume has not been read, so nothing is known yet. */
  "NOT_READ",
]);
export type FindingBasis = z.infer<typeof FindingBasisSchema>;

export const CandidateFindingSchema = z
  .strictObject({
    basis: FindingBasisSchema,
    /** Set for ledger entries. */
    requirement: z
      .strictObject({ id: IdSchema, label: z.string(), jobId: IdSchema, jobTitle: z.string() })
      .nullable(),
    state: EvidenceStateSchema.nullable(),
    hasConflict: z.boolean(),
    text: boundedText(2_000),
    sources: z.array(SourcePassageSchema),
  })
  .refine(
    (finding) =>
      finding.basis === "APPROVED_LEDGER"
        ? finding.requirement !== null &&
          finding.state !== null &&
          (finding.sources.length > 0 || finding.state === "missing" || finding.state === "unclear")
        : finding.requirement === null &&
          finding.state === null &&
          finding.sources.length > 0 === (finding.basis === "RESUME"),
    { message: "A finding needs the sources and ledger details that its basis calls for" },
  );
export type CandidateFinding = z.infer<typeof CandidateFindingSchema>;

export const CandidateQueryOutcomeSchema = z.enum([
  "ANSWERED",
  "NO_MATCHES",
  /** The question could not be turned into a search. */
  "NOT_UNDERSTOOD",
  /** It asked for a ranking, a hiring decision or a protected characteristic. */
  "DECLINED",
]);
export type CandidateQueryOutcome = z.infer<typeof CandidateQueryOutcomeSchema>;

/**
 * Built by the API from stored evidence. No model writes any of this text. The
 * strict objects have no place for a score, a rank or a recommendation.
 */
export const CandidateQueryResponseSchema = z.strictObject({
  outcome: CandidateQueryOutcomeSchema,
  answer: boundedText(1_000),
  /** Alphabetical by name. The order is not a ranking. */
  matches: z.array(
    z.strictObject({
      candidateId: IdSchema,
      displayName: z.string(),
      findings: z.array(CandidateFindingSchema).min(1),
    }),
  ),
  /** What the answer does not cover, such as unread resumes or waiting suggestions. */
  limitations: z.array(boundedText(500)),
  /** Questions that can be answered instead, or next. */
  suggestedQuestions: z.array(boundedText(300)).max(5),
  /** Whether simple rules or a live model turned the question into a search. */
  interpretedBy: z.enum(["RULES", "MODEL"]),
});
export type CandidateQueryResponse = z.infer<typeof CandidateQueryResponseSchema>;

// --- Endpoints ------------------------------------------------------------------

const jobParams = z.object({ jobId: IdSchema });
const candidateParams = z.object({ candidateId: IdSchema });
const jobCandidateParams = z.object({ jobId: IdSchema, candidateId: IdSchema });
const evidenceParams = z.object({ evidenceItemId: IdSchema });
const proposalParams = z.object({ proposalId: IdSchema });
const sessionParams = z.object({ sessionId: IdSchema });
const AI_ERRORS = ["NOT_FOUND", "AI_UNAVAILABLE", "AI_INVALID_OUTPUT"] as const;

const REVIEW_ERRORS = ["NOT_FOUND", "PROPOSAL_ALREADY_REVIEWED", "PROPOSAL_STALE"] as const;

const none = { params: null, query: null, body: null, requestType: "none" } as const;
const proposed = { status: "proposed", access: "workspace" } as const;
const implemented = { status: "implemented", access: "workspace" } as const;

export const endpoints = {
  getHealth: defineEndpoint({
    ...none,
    method: "GET",
    path: "/health",
    summary: "Report that the API process is running",
    owner: "shared",
    status: "implemented",
    access: "public",
    successStatus: 200,
    response: HealthResponseSchema,
    errors: [],
  }),

  getCurrentUser: defineEndpoint({
    ...none,
    method: "GET",
    path: "/me",
    summary: "Get the signed-in user and their workspaces",
    owner: "shared",
    status: "implemented",
    access: "user",
    successStatus: 200,
    response: CurrentUserSchema,
    errors: [],
  }),

  createJob: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/jobs",
    summary: "Create a job from a pasted description",
    owner: "abhijit",
    successStatus: 201,
    requestType: "json",
    body: CreateJobRequestSchema,
    response: JobSchema,
    errors: ["CONFLICT"],
  }),
  listJobs: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/jobs",
    summary: "List jobs, newest first",
    owner: "abhijit",
    successStatus: 200,
    query: PaginationQuerySchema,
    response: pageOf(JobSchema),
    errors: [],
  }),
  getJob: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/jobs/:jobId",
    summary: "Get a job with its requirements",
    owner: "abhijit",
    successStatus: 200,
    params: jobParams,
    response: JobDetailSchema,
    errors: ["NOT_FOUND"],
  }),
  analyzeJob: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/jobs/:jobId/analyze",
    summary:
      "Extract requirements for approval. CONFLICT while an analysis runs, and once the job has requirements, unless they are unapproved, unused, `replaceUnapproved` is set and `requirementIds` names exactly them",
    owner: "abhijit",
    successStatus: 200,
    requestType: "json",
    params: jobParams,
    body: AnalyzeJobRequestSchema,
    response: JobAnalysisResponseSchema,
    errors: [...AI_ERRORS, "CONFLICT"],
  }),
  approveRequirements: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/jobs/:jobId/requirements/approve",
    summary:
      "Approve a draft's requirements, with a recruiter's corrections, and make the job READY. CONFLICT when they are not the ones the job has now, or are already approved",
    owner: "abhijit",
    successStatus: 200,
    requestType: "json",
    params: jobParams,
    body: ApproveRequirementsRequestSchema,
    response: JobDetailSchema,
    errors: ["NOT_FOUND", "CONFLICT"],
  }),

  uploadResumes: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/jobs/:jobId/resumes",
    summary: "Upload resumes as multipart form data in the `files` field",
    owner: "garvit",
    successStatus: 201,
    requestType: "multipart",
    params: jobParams,
    response: ResumeUploadResponseSchema,
    errors: ["NOT_FOUND", "CONFLICT", "PAYLOAD_TOO_LARGE", "UNSUPPORTED_MEDIA_TYPE"],
  }),
  listCandidates: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/candidates",
    summary: "List candidates, newest first, optionally for one job",
    owner: "garvit",
    successStatus: 200,
    query: PaginationQuerySchema.extend({ jobId: IdSchema.optional() }),
    response: pageOf(CandidateSchema),
    errors: [],
  }),
  getCandidate: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/candidates/:candidateId",
    summary: "Get a candidate with document metadata",
    owner: "garvit",
    successStatus: 200,
    params: candidateParams,
    response: CandidateDetailSchema,
    errors: ["NOT_FOUND"],
  }),
  updateCandidate: defineEndpoint({
    ...none,
    ...proposed,
    method: "PATCH",
    path: "/candidates/:candidateId",
    summary: "Correct a candidate's contact details",
    owner: "garvit",
    successStatus: 200,
    requestType: "json",
    params: candidateParams,
    body: UpdateCandidateRequestSchema,
    response: CandidateSchema,
    errors: ["NOT_FOUND"],
  }),
  processCandidate: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/candidates/:candidateId/process",
    summary: "Extract the profile. Safe to repeat. CONFLICT while another run is active",
    owner: "garvit",
    successStatus: 200,
    params: candidateParams,
    response: CandidateDetailSchema,
    errors: [...AI_ERRORS, "CONFLICT"],
  }),
  deleteCandidate: defineEndpoint({
    ...none,
    ...implemented,
    method: "DELETE",
    path: "/candidates/:candidateId",
    summary: "Delete a candidate with all documents, evidence and interviews",
    owner: "garvit",
    successStatus: 204,
    params: candidateParams,
    response: null,
    errors: ["NOT_FOUND"],
  }),

  mapEvidence: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/jobs/:jobId/candidates/:candidateId/evidence/map",
    summary: "Propose evidence from resumes. CONFLICT until job and candidate are READY",
    owner: "garvit",
    successStatus: 200,
    params: jobCandidateParams,
    response: MapEvidenceResponseSchema,
    errors: [...AI_ERRORS, "CONFLICT"],
  }),
  getLedger: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/jobs/:jobId/candidates/:candidateId/ledger",
    summary: "Get the approved evidence ledger",
    owner: "garvit",
    successStatus: 200,
    params: jobCandidateParams,
    response: EvidenceLedgerSchema,
    errors: ["NOT_FOUND"],
  }),
  getEvidenceHistory: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/evidence/:evidenceItemId/history",
    summary: "List every revision of an evidence item, oldest first",
    owner: "garvit",
    successStatus: 200,
    params: evidenceParams,
    response: z.object({ revisions: z.array(EvidenceRevisionSchema) }),
    errors: ["NOT_FOUND"],
  }),

  createEvidenceProposal: defineEndpoint({
    ...none,
    ...proposed,
    method: "POST",
    path: "/evidence/:evidenceItemId/proposals",
    summary: "Propose a recruiter's correction to one evidence item",
    owner: "garvit",
    successStatus: 201,
    requestType: "json",
    params: evidenceParams,
    body: CreateProposalRequestSchema,
    response: EvidenceChangeProposalSchema,
    errors: ["NOT_FOUND", "CONFLICT"],
  }),
  listEvidenceProposals: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/evidence-proposals",
    summary: "List proposals, newest first, filtered by candidate, job or review status",
    owner: "garvit",
    successStatus: 200,
    query: PaginationQuerySchema.extend({
      candidateId: IdSchema.optional(),
      jobId: IdSchema.optional(),
      reviewStatus: ReviewStatusSchema.optional(),
    }),
    response: pageOf(EvidenceChangeProposalSchema),
    errors: [],
  }),
  getEvidenceProposal: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/evidence-proposals/:proposalId",
    summary: "Get one proposal with its source passages",
    owner: "garvit",
    successStatus: 200,
    params: proposalParams,
    response: EvidenceChangeProposalSchema,
    errors: ["NOT_FOUND"],
  }),
  approveEvidenceProposal: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/evidence-proposals/:proposalId/approve",
    summary: "Apply a proposal to the ledger and record the revision, atomically",
    owner: "garvit",
    successStatus: 200,
    requestType: "json",
    params: proposalParams,
    body: ReviewProposalRequestSchema,
    response: ApproveProposalResponseSchema,
    errors: REVIEW_ERRORS,
  }),
  rejectEvidenceProposal: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/evidence-proposals/:proposalId/reject",
    summary: "Reject a proposal and leave the ledger unchanged. Works on stale proposals",
    owner: "garvit",
    successStatus: 200,
    requestType: "json",
    params: proposalParams,
    body: ReviewProposalRequestSchema,
    response: EvidenceChangeProposalSchema,
    errors: ["NOT_FOUND", "PROPOSAL_ALREADY_REVIEWED"],
  }),

  listInterviews: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/interviews",
    summary: "List interview sessions, newest first",
    owner: "garvit",
    successStatus: 200,
    query: PaginationQuerySchema.extend({
      candidateId: IdSchema.optional(),
      jobId: IdSchema.optional(),
    }),
    response: pageOf(InterviewListItemSchema),
    errors: [],
  }),
  createInterview: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/interviews",
    summary: "Create an interview session. CONFLICT until the job is READY",
    owner: "garvit",
    successStatus: 201,
    requestType: "json",
    body: CreateInterviewRequestSchema,
    response: InterviewSessionSchema,
    errors: ["NOT_FOUND", "CONFLICT"],
  }),
  getInterview: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/interviews/:sessionId",
    summary: "Get a session with its questions and notes",
    owner: "garvit",
    successStatus: 200,
    params: sessionParams,
    response: InterviewDetailSchema,
    errors: ["NOT_FOUND"],
  }),
  generateQuestions: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/interviews/:sessionId/questions",
    summary: "Generate initial questions from gaps. CONFLICT when every gap has one",
    owner: "garvit",
    successStatus: 201,
    requestType: "json",
    params: sessionParams,
    body: GenerateQuestionsRequestSchema,
    response: QuestionListSchema,
    errors: [...AI_ERRORS, "CONFLICT"],
  }),
  addNote: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/interviews/:sessionId/notes",
    summary: "Add an immutable interview note",
    owner: "garvit",
    successStatus: 201,
    requestType: "json",
    params: sessionParams,
    body: CreateNoteRequestSchema,
    response: InterviewNoteSchema,
    errors: ["NOT_FOUND"],
  }),
  proposeEvidenceFromNotes: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/interviews/:sessionId/evidence-proposals",
    summary: "Propose evidence changes from notes. The ledger does not change",
    owner: "garvit",
    successStatus: 201,
    requestType: "json",
    params: sessionParams,
    body: NoteSelectionRequestSchema,
    response: NoteEvidenceResponseSchema,
    errors: [...AI_ERRORS, "CONFLICT"],
  }),
  generateFollowUps: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/interviews/:sessionId/follow-ups",
    summary: "Generate follow-up questions from notes and the ledger",
    owner: "garvit",
    successStatus: 201,
    requestType: "json",
    params: sessionParams,
    body: NoteSelectionRequestSchema,
    response: QuestionListSchema,
    errors: AI_ERRORS,
  }),

  createReport: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/interviews/:sessionId/reports",
    summary: "Save a report of the approved evidence. No model is used",
    owner: "garvit",
    successStatus: 201,
    params: sessionParams,
    response: EvaluationReportSchema,
    errors: ["NOT_FOUND"],
  }),
  getReport: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/reports/:reportId",
    summary: "Get a saved report",
    owner: "garvit",
    successStatus: 200,
    params: z.object({ reportId: IdSchema }),
    response: EvaluationReportSchema,
    errors: ["NOT_FOUND"],
  }),

  queryCandidates: defineEndpoint({
    ...none,
    ...implemented,
    method: "POST",
    path: "/candidate-queries",
    summary: "Answer a question about the candidate pool with cited sources",
    owner: "garvit",
    successStatus: 200,
    requestType: "json",
    body: CandidateQueryRequestSchema,
    response: CandidateQueryResponseSchema,
    errors: AI_ERRORS,
  }),
  listAuditEvents: defineEndpoint({
    ...none,
    ...implemented,
    method: "GET",
    path: "/audit-events",
    summary: "List audit events, newest first",
    owner: "garvit",
    successStatus: 200,
    query: PaginationQuerySchema.extend({
      entityType: AuditEntityTypeSchema.optional(),
      entityId: IdSchema.optional(),
    }),
    response: pageOf(AuditEventSchema),
    errors: [],
  }),
} as const;

export type EndpointName = keyof typeof endpoints;
