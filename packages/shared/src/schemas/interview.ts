import { z } from "zod";
import { boundedText, IdSchema, TimestampSchema, TimestampsSchema } from "./common.js";

export const InterviewSessionStatusSchema = z.enum(["PLANNED", "IN_PROGRESS", "COMPLETED"]);
export type InterviewSessionStatus = z.infer<typeof InterviewSessionStatusSchema>;

export const InterviewSessionSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  ledgerId: IdSchema,
  jobId: IdSchema,
  candidateId: IdSchema,
  title: boundedText(200),
  status: InterviewSessionStatusSchema,
  ...TimestampsSchema.shape,
});
export type InterviewSession = z.infer<typeof InterviewSessionSchema>;

export const InterviewQuestionKindSchema = z.enum(["INITIAL", "FOLLOW_UP"]);
export type InterviewQuestionKind = z.infer<typeof InterviewQuestionKindSchema>;

export const InterviewQuestionSchema = z
  .object({
    id: IdSchema,
    workspaceId: IdSchema,
    sessionId: IdSchema,
    kind: InterviewQuestionKindSchema,
    /** The requirement whose evidence gap this question explores. */
    requirementId: IdSchema,
    /** The note that prompted a follow-up. Null for initial questions. */
    triggerNoteId: IdSchema.nullable(),
    text: boundedText(1_000),
    rationale: boundedText(1_000),
    position: z.number().int().min(0),
    createdAt: TimestampSchema,
  })
  .refine((q) => (q.kind === "FOLLOW_UP") === (q.triggerNoteId !== null), {
    message: "Follow-up questions need a triggerNoteId and initial questions must not have one",
    path: ["triggerNoteId"],
  });
export type InterviewQuestion = z.infer<typeof InterviewQuestionSchema>;

/** Recruiter-entered and immutable, because evidence can quote it. */
export const InterviewNoteSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  sessionId: IdSchema,
  questionId: IdSchema.nullable(),
  text: boundedText(10_000),
  createdAt: TimestampSchema,
});
export type InterviewNote = z.infer<typeof InterviewNoteSchema>;
