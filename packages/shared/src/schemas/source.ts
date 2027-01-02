import { z } from "zod";
import { boundedText, IdSchema, TimestampSchema, TimestampsSchema } from "./common.js";

export const SourceDocumentKindSchema = z.enum(["JOB_DESCRIPTION", "RESUME"]);
export type SourceDocumentKind = z.infer<typeof SourceDocumentKindSchema>;

export const SourceDocumentStatusSchema = z.enum(["UPLOADED", "PROCESSING", "READY", "FAILED"]);
export type SourceDocumentStatus = z.infer<typeof SourceDocumentStatusSchema>;

export const ACCEPTED_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
] as const;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const MAX_RESUMES_PER_UPLOAD = 10;

/**
 * Metadata for an uploaded file. The storage path and the extracted text are
 * deliberately absent: they stay on the server.
 */
export const SourceDocumentSchema = z
  .object({
    id: IdSchema,
    workspaceId: IdSchema,
    kind: SourceDocumentKindSchema,
    jobId: IdSchema.nullable(),
    candidateId: IdSchema.nullable(),
    fileName: boundedText(255),
    mimeType: z.enum(ACCEPTED_DOCUMENT_MIME_TYPES),
    sizeBytes: z.number().int().positive().max(MAX_DOCUMENT_BYTES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    status: SourceDocumentStatusSchema,
    ...TimestampsSchema.shape,
  })
  .refine((doc) => (doc.kind === "RESUME" ? doc.candidateId !== null : doc.jobId !== null), {
    message: "A resume needs a candidateId and a job description needs a jobId",
  });
export type SourceDocument = z.infer<typeof SourceDocumentSchema>;

export const SourceTypeSchema = z.enum(["resume", "interview_note"]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

const resumePassage = {
  sourceType: z.literal("resume"),
  sourceDocumentId: IdSchema,
  interviewNoteId: z.null(),
  /** PDF only. Other formats have no fixed pages. */
  page: z.number().int().positive().nullable(),
  /** Set by the API from the document, for example "Experience, paragraph 6". */
  section: boundedText(200).nullable(),
  /** Verbatim text from the source. Never a paraphrase. */
  passage: boundedText(2_000),
};

const notePassage = {
  sourceType: z.literal("interview_note"),
  sourceDocumentId: z.null(),
  interviewNoteId: IdSchema,
  page: z.null(),
  section: z.null(),
  passage: boundedText(2_000),
};

/**
 * A quoted passage and where it came from. Agents and recruiters submit this
 * shape. The API checks the passage against the stored source before saving it.
 */
export const SourcePassageSchema = z.discriminatedUnion("sourceType", [
  z.strictObject(resumePassage),
  z.strictObject(notePassage),
]);
export type SourcePassage = z.infer<typeof SourcePassageSchema>;

const referenceFields = {
  id: IdSchema,
  workspaceId: IdSchema,
  candidateId: IdSchema,
  requirementId: IdSchema,
  createdAt: TimestampSchema,
};

/**
 * A verified passage, saved with a stable ID. Immutable. The API creates these;
 * an ID supplied by a model or a client is never accepted as a new reference.
 */
export const SourceReferenceSchema = z.discriminatedUnion("sourceType", [
  z.strictObject({ ...resumePassage, ...referenceFields }),
  z.strictObject({ ...notePassage, ...referenceFields }),
]);
export type SourceReference = z.infer<typeof SourceReferenceSchema>;
