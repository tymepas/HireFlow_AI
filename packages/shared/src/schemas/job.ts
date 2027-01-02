import { z } from "zod";
import { boundedText, IdSchema, TimestampsSchema } from "./common.js";

/** Processing state of the job description. */
export const JobStatusSchema = z.enum(["DRAFT", "ANALYZING", "READY", "FAILED", "ARCHIVED"]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

/**
 * The API stops waiting for the AI service after this long, whatever the service asks for,
 * such as a long Retry-After. Clients must wait longer, because the result is saved after it.
 */
export const ANALYSIS_DEADLINE_MS = 9 * 60_000;

/**
 * An ANALYZING job that has not changed for this long was abandoned, for example by a
 * server that stopped, and may be analyzed again. Longer than ANALYSIS_DEADLINE_MS and the
 * time it takes to save a result, so that an active analysis is never taken over.
 */
export const ANALYSIS_ABANDONED_AFTER_MS = 12 * 60_000;

export const JobSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  title: boundedText(200),
  department: boundedText(120).nullable(),
  location: boundedText(120).nullable(),
  description: boundedText(50_000),
  status: JobStatusSchema,
  ...TimestampsSchema.shape,
});
export type Job = z.infer<typeof JobSchema>;

export const RequirementCategorySchema = z.enum([
  "SKILL",
  "EXPERIENCE",
  "EDUCATION",
  "CERTIFICATION",
  "RESPONSIBILITY",
  "OTHER",
]);
export type RequirementCategory = z.infer<typeof RequirementCategorySchema>;

export const RequirementImportanceSchema = z.enum(["REQUIRED", "PREFERRED"]);
export type RequirementImportance = z.infer<typeof RequirementImportanceSchema>;

export const JobRequirementSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  jobId: IdSchema,
  label: boundedText(200),
  description: boundedText(2_000),
  category: RequirementCategorySchema,
  importance: RequirementImportanceSchema,
  position: z.number().int().min(0),
  /** Verbatim excerpt from the job description that this requirement came from. */
  sourceExcerpt: boundedText(2_000),
  ...TimestampsSchema.shape,
});
export type JobRequirement = z.infer<typeof JobRequirementSchema>;
