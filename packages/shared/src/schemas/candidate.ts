import { z } from "zod";
import { boundedText, IdSchema, TimestampsSchema } from "./common.js";
import { SourcePassageSchema } from "./source.js";

/**
 * Document-processing state only. There is intentionally no "selected",
 * "rejected" or score field: hiring decisions stay with the recruiter.
 */
export const CandidateStatusSchema = z.enum(["PROCESSING", "READY", "FAILED"]);
export type CandidateStatus = z.infer<typeof CandidateStatusSchema>;

const sources = z.array(SourcePassageSchema).min(1);

/** Structured resume content. Every entry carries the text it came from. */
export const CandidateProfileSchema = z.strictObject({
  headline: boundedText(300).nullable(),
  summary: z.strictObject({ text: boundedText(2_000), sources }).nullable(),
  skills: z.array(z.strictObject({ name: boundedText(120), sources })),
  experience: z.array(
    z.strictObject({
      title: boundedText(200),
      organization: boundedText(200),
      /** As written in the resume, for example "Mar 2022". */
      startDate: boundedText(40).nullable(),
      endDate: boundedText(40).nullable(),
      summary: boundedText(4_000).nullable(),
      sources,
    }),
  ),
  projects: z.array(
    z.strictObject({ name: boundedText(200), summary: boundedText(2_000).nullable(), sources }),
  ),
  education: z.array(
    z.strictObject({
      qualification: boundedText(200),
      institution: boundedText(200),
      sources,
    }),
  ),
  certifications: z.array(z.strictObject({ name: boundedText(200), sources })),
});
export type CandidateProfile = z.infer<typeof CandidateProfileSchema>;

export const CandidateSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  displayName: boundedText(200),
  email: z.email().nullable(),
  phone: boundedText(40).nullable(),
  status: CandidateStatusSchema,
  /** Null until resume processing has finished. */
  profile: CandidateProfileSchema.nullable(),
  ...TimestampsSchema.shape,
});
export type Candidate = z.infer<typeof CandidateSchema>;
