import { z } from "zod";
import { boundedText, IdSchema, TimestampSchema } from "./common.js";
import {
  checkEvidenceClaim,
  evidenceClaimFields,
  EvidenceOriginSchema,
  EvidenceStateSchema,
  type EvidenceItem,
} from "./evidence.js";
import { SourceReferenceSchema } from "./source.js";

/** Where a proposal is in human review. Unrelated to the evidence state. */
export const ReviewStatusSchema = z.enum(["proposed", "approved", "rejected"]);
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;

/**
 * A suggested change to one ledger item. It has no effect on the ledger until a
 * person approves it, and a rejected proposal leaves the evidence untouched.
 */
export const EvidenceChangeProposalSchema = z
  .object({
    id: IdSchema,
    workspaceId: IdSchema,
    ledgerId: IdSchema,
    evidenceItemId: IdSchema,
    candidateId: IdSchema,
    requirementId: IdSchema,

    /** The item and ledger as they were when the proposal was made. */
    baseRevision: z.number().int().positive(),
    baseLedgerVersion: z.number().int().positive(),
    existingState: EvidenceStateSchema,

    proposed: z
      .strictObject({ ...evidenceClaimFields, sources: z.array(SourceReferenceSchema).max(20) })
      .superRefine(checkEvidenceClaim),
    reason: boundedText(1_000),
    origin: EvidenceOriginSchema.exclude(["LEDGER_CREATED"]),
    proposedAt: TimestampSchema,

    reviewStatus: ReviewStatusSchema,
    /** Taken from the signed-in user, never from a request body or a model. */
    reviewerId: IdSchema.nullable(),
    reviewedAt: TimestampSchema.nullable(),
    reviewerExplanation: boundedText(1_000).nullable(),
  })
  .refine(
    (p) =>
      p.reviewStatus === "proposed"
        ? p.reviewerId === null && p.reviewedAt === null && p.reviewerExplanation === null
        : p.reviewerId !== null && p.reviewedAt !== null,
    { message: "A reviewed proposal needs a reviewer and a time, and an open one has neither" },
  );
export type EvidenceChangeProposal = z.infer<typeof EvidenceChangeProposalSchema>;

/**
 * True when the ledger item has changed since the proposal was made. Approval
 * then fails with PROPOSAL_STALE. Changes to other items do not matter, so
 * several proposals from one interview can be approved one after another.
 */
export const isProposalStale = (
  proposal: Pick<EvidenceChangeProposal, "baseRevision">,
  item: Pick<EvidenceItem, "revision">,
): boolean => proposal.baseRevision !== item.revision;
