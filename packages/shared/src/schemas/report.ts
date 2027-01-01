import { z } from "zod";
import { boundedText, IdSchema, TimestampSchema } from "./common.js";
import { checkEvidenceClaim, evidenceClaimFields } from "./evidence.js";
import { SourceReferenceSchema } from "./source.js";

/**
 * A standardized summary of approved evidence. Open proposals are not included. Both objects are strict, so a score,
 * rank or hire/reject recommendation fails validation.
 */
export const EvaluationReportSchema = z.strictObject({
  id: IdSchema,
  workspaceId: IdSchema,
  sessionId: IdSchema,
  ledgerId: IdSchema,
  /** The ledger version this report describes. */
  ledgerVersion: z.number().int().min(0),
  summary: boundedText(5_000),
  requirements: z.array(
    z
      .strictObject({
        requirementId: IdSchema,
        ...evidenceClaimFields,
        sources: z.array(SourceReferenceSchema),
      })
      .superRefine(checkEvidenceClaim),
  ),
  openQuestions: z.array(boundedText(1_000)),
  createdAt: TimestampSchema,
});
export type EvaluationReport = z.infer<typeof EvaluationReportSchema>;
