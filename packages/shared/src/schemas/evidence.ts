import { z } from "zod";
import { boundedText, IdSchema, TimestampSchema, TimestampsSchema } from "./common.js";
import { SourcePassageSchema, SourceReferenceSchema } from "./source.js";

/**
 * What the sources say about a requirement, not what the candidate can do.
 * "missing" means "no evidence found or approved so far". It never means that
 * the candidate lacks the ability. Conflicts are a separate flag, not a state.
 */
export const EvidenceStateSchema = z.enum(["supported", "partial", "unclear", "missing"]);
export type EvidenceState = z.infer<typeof EvidenceStateSchema>;

export const EVIDENCE_STATE_INFO: Record<EvidenceState, { label: string; meaning: string }> = {
  supported: {
    label: "Supported",
    meaning: "The sources directly support this requirement.",
  },
  partial: {
    label: "Partial",
    meaning: "The sources support part of this requirement.",
  },
  unclear: {
    label: "Unclear",
    meaning: "The sources mention this, but not clearly enough to interpret.",
  },
  missing: {
    label: "Missing",
    meaning: "No evidence yet. This does not mean the candidate lacks the ability.",
  },
};

export const EvidenceOriginSchema = z.enum([
  /** The empty item written when a ledger is created. */
  "LEDGER_CREATED",
  "RESUME_MAPPING",
  "INTERVIEW_UPDATE",
  "RECRUITER_EDIT",
]);
export type EvidenceOrigin = z.infer<typeof EvidenceOriginSchema>;

/** The fields that describe evidence wherever it appears. */
export interface EvidenceClaim {
  state: EvidenceState;
  hasConflict: boolean;
  conflictExplanation: string | null;
  sources: readonly unknown[];
}

/** Returns an explanation when the parts of a claim contradict each other. */
export function evidenceClaimProblem(claim: EvidenceClaim): string | null {
  const count = claim.sources.length;
  if ((claim.state === "supported" || claim.state === "partial") && count < 1) {
    return `Evidence marked ${claim.state} needs at least one source`;
  }
  if (claim.state === "missing" && count > 0) return "Evidence marked missing cannot have sources";
  if (claim.hasConflict && count < 2) return "A conflict needs at least two sources";
  if (claim.hasConflict !== (claim.conflictExplanation !== null)) {
    return "Set conflictExplanation when, and only when, hasConflict is true";
  }
  return null;
}

export const checkEvidenceClaim = (claim: EvidenceClaim, ctx: z.RefinementCtx) => {
  const message = evidenceClaimProblem(claim);
  if (message) ctx.addIssue({ code: "custom", message });
};

export const evidenceClaimFields = {
  state: EvidenceStateSchema,
  summary: boundedText(2_000),
  /** True when sources disagree. Independent of `state`. */
  hasConflict: z.boolean(),
  conflictExplanation: boundedText(1_000).nullable(),
};

/** Evidence as an agent or recruiter submits it, before its passages are verified. */
export const EvidenceDraftSchema = z
  .strictObject({
    ...evidenceClaimFields,
    sources: z.array(SourcePassageSchema).max(20),
    /** Why the ledger should change. */
    reason: boundedText(1_000),
  })
  .superRefine(checkEvidenceClaim);
export type EvidenceDraft = z.infer<typeof EvidenceDraftSchema>;

const savedSources = z.array(SourceReferenceSchema).max(20);

/** Approved evidence for one requirement. Earlier versions live in EvidenceRevision. */
export const EvidenceItemSchema = z
  .object({
    id: IdSchema,
    workspaceId: IdSchema,
    ledgerId: IdSchema,
    candidateId: IdSchema,
    requirementId: IdSchema,
    /** Starts at 1 and always equals the newest EvidenceRevision. */
    revision: z.number().int().positive(),
    ...evidenceClaimFields,
    sources: savedSources,
    origin: EvidenceOriginSchema,
    ...TimestampsSchema.shape,
  })
  .superRefine(checkEvidenceClaim);
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

/** Append-only snapshot, written in the same transaction as every ledger change. */
export const EvidenceRevisionSchema = z
  .object({
    id: IdSchema,
    workspaceId: IdSchema,
    evidenceItemId: IdSchema,
    revision: z.number().int().positive(),
    ...evidenceClaimFields,
    sources: savedSources,
    origin: EvidenceOriginSchema,
    reason: boundedText(1_000),
    /** The approved proposal behind this revision. Null only for revision 1. */
    proposalId: IdSchema.nullable(),
    approvedBy: IdSchema.nullable(),
    createdAt: TimestampSchema,
  })
  .superRefine(checkEvidenceClaim)
  .refine(
    (entry) =>
      entry.revision === 1
        ? entry.proposalId === null && entry.approvedBy === null
        : entry.proposalId !== null && entry.approvedBy !== null,
    { message: "Every revision after the first needs an approved proposal and a reviewer" },
  );
export type EvidenceRevision = z.infer<typeof EvidenceRevisionSchema>;

/** All approved evidence for one candidate against one job. */
export const EvidenceLedgerSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  jobId: IdSchema,
  candidateId: IdSchema,
  /** Increases with every approved change, so reports can cite the state they used. */
  version: z.number().int().min(1),
  items: z.array(EvidenceItemSchema),
  ...TimestampsSchema.shape,
});
export type EvidenceLedger = z.infer<typeof EvidenceLedgerSchema>;
