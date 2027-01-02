import { randomUUID } from "node:crypto";
import type { ReviewStatus } from "@hireflow/shared";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { AppError } from "../utils/errors.js";
import { lockFor } from "./candidate.repository.js";

export interface ProposalReview {
  workspaceId: string;
  proposalId: string;
  /** The signed-in person. Never take this from a request body or a model. */
  reviewerId: string;
  explanation: string | null;
  requestId: string | null;
}

/** Marks an open proposal as reviewed. Of two concurrent reviews, only one succeeds. */
async function recordReview(
  tx: Prisma.TransactionClient,
  review: ProposalReview,
  reviewStatus: "approved" | "rejected",
) {
  const { workspaceId, proposalId, reviewerId, explanation, requestId } = review;
  const { count } = await tx.evidenceChangeProposal.updateMany({
    where: { id: proposalId, workspaceId, reviewStatus: "proposed" },
    data: {
      reviewStatus,
      reviewerId,
      reviewedAt: new Date(),
      reviewerExplanation: explanation,
    },
  });
  const proposal = await tx.evidenceChangeProposal.findFirst({
    where: { id: proposalId, workspaceId },
  });
  if (!proposal) throw new AppError("NOT_FOUND", "Proposal not found");
  if (count === 0) {
    throw new AppError("PROPOSAL_ALREADY_REVIEWED", "This proposal has already been reviewed");
  }

  await tx.auditEvent.create({
    data: {
      workspaceId,
      actorType: "RECRUITER",
      actorId: reviewerId,
      action:
        reviewStatus === "approved" ? "EVIDENCE_PROPOSAL_APPROVED" : "EVIDENCE_PROPOSAL_REJECTED",
      entityType: "EVIDENCE_PROPOSAL",
      entityId: proposalId,
      summary:
        reviewStatus === "approved"
          ? `Evidence changed from ${proposal.existingState} to ${proposal.proposedState}`
          : `Evidence kept as ${proposal.existingState}`,
      requestId,
    },
  });
  return proposal;
}

/**
 * Applies a proposal to the ledger. The review, the evidence change, its history
 * row, the ledger version and the audit event are saved together or not at all.
 */
export const approveProposal = (prisma: PrismaClient, review: ProposalReview) =>
  prisma.$transaction(async (tx) => {
    const proposal = await recordReview(tx, review, "approved");
    const { workspaceId, evidenceItemId, baseRevision, origin, sourceReferenceIds } = proposal;
    const revision = baseRevision + 1;
    const evidence = {
      state: proposal.proposedState,
      summary: proposal.proposedSummary,
      hasConflict: proposal.proposedHasConflict,
      conflictExplanation: proposal.proposedConflictExplanation,
      sourceReferenceIds,
      origin,
      revision,
    };

    const { count } = await tx.evidenceItem.updateMany({
      where: { id: evidenceItemId, workspaceId, revision: baseRevision },
      data: evidence,
    });
    // Throwing also rolls back the review, so the proposal can still be rejected.
    if (count === 0) {
      throw new AppError("PROPOSAL_STALE", "The evidence changed after this proposal was made");
    }

    await tx.evidenceRevision.create({
      data: {
        ...evidence,
        workspaceId,
        evidenceItemId,
        reason: proposal.reason,
        proposalId: proposal.id,
        approvedBy: review.reviewerId,
      },
    });
    const { version } = await tx.evidenceLedger.update({
      where: { id: proposal.ledgerId },
      data: { version: { increment: 1 } },
    });
    const item = await tx.evidenceItem.findUniqueOrThrow({ where: { id: evidenceItemId } });
    return { proposal, item, ledgerVersion: version };
  });

/** Closes a proposal without touching the ledger. Works on stale proposals too. */
export const rejectProposal = (prisma: PrismaClient, review: ProposalReview) =>
  prisma.$transaction((tx) => recordReview(tx, review, "rejected"));

export const findProposal = (prisma: PrismaClient, workspaceId: string, proposalId: string) =>
  prisma.evidenceChangeProposal.findFirst({ where: { id: proposalId, workspaceId } });

export interface ProposalFilter {
  take: number;
  cursor?: string | undefined;
  candidateId?: string | undefined;
  jobId?: string | undefined;
  reviewStatus?: ReviewStatus | undefined;
}

/**
 * Newest first, using keyset pagination on `(proposedAt, id)`.
 *
 * The cursor is resolved within the workspace independently of any filter so
 * that approving or rejecting the cursor proposal between pages never causes a
 * row to be skipped or duplicated.
 */
export async function findProposals(
  prisma: PrismaClient,
  workspaceId: string,
  { take, cursor, candidateId, jobId, reviewStatus }: ProposalFilter,
) {
  let keysetBoundary: { proposedAt: Date; id: string } | undefined;

  if (cursor) {
    const row = await prisma.evidenceChangeProposal.findFirst({
      where: { id: cursor, workspaceId },
      select: { proposedAt: true, id: true },
    });
    if (!row) return [];
    keysetBoundary = row;
  }

  return prisma.evidenceChangeProposal.findMany({
    where: {
      workspaceId,
      ...(candidateId ? { candidateId } : {}),
      ...(reviewStatus ? { reviewStatus } : {}),
      ...(jobId ? { evidenceItem: { ledger: { jobId } } } : {}),
      ...(keysetBoundary
        ? {
            OR: [
              { proposedAt: { lt: keysetBoundary.proposedAt } },
              { proposedAt: keysetBoundary.proposedAt, id: { lt: keysetBoundary.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ proposedAt: "desc" }, { id: "desc" }],
    take,
  });
}

export const findSourceReferences = (
  prisma: PrismaClient | Prisma.TransactionClient,
  workspaceId: string,
  ids: string[],
) =>
  ids.length === 0
    ? Promise.resolve([])
    : prisma.sourceReference.findMany({ where: { workspaceId, id: { in: ids } } });

export const findLedger = (
  db: PrismaClient | Prisma.TransactionClient,
  workspaceId: string,
  jobId: string,
  candidateId: string,
) =>
  db.evidenceLedger.findFirst({
    where: { workspaceId, jobId, candidateId },
    // The order of the job's requirements.
    include: { items: { orderBy: { requirement: { position: "asc" } } } },
  });
export type LedgerWithItems = NonNullable<Awaited<ReturnType<typeof findLedger>>>;

/** Adds a "missing" item for every requirement that a ledger has none for. */
async function addMissingItems(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  ledgers: readonly { id: string; candidateId: string; items: readonly { requirementId: string }[] }[],
  requirementIds: readonly string[],
): Promise<void> {
  const items = ledgers.flatMap((ledger) => {
    const covered = new Set(ledger.items.map((item) => item.requirementId));
    return requirementIds
      .filter((requirementId) => !covered.has(requirementId))
      .map((requirementId) => ({
        id: randomUUID(),
        workspaceId,
        ledgerId: ledger.id,
        candidateId: ledger.candidateId,
        requirementId,
        summary: "No evidence has been approved for this requirement yet.",
      }));
  });
  if (items.length === 0) return;
  await tx.evidenceItem.createMany({ data: items });
  await tx.evidenceRevision.createMany({
    data: items.map((item) => ({
      workspaceId,
      evidenceItemId: item.id,
      revision: 1,
      state: "missing",
      summary: item.summary,
      origin: "LEDGER_CREATED",
      reason: "Ledger created",
    })),
  });
}

/**
 * Creates the ledger for a candidate and job, and a "missing" item for every
 * requirement that has none. Safe to repeat. The requirements must come from
 * `lockJobForLedger` in the same transaction.
 *
 * `created` is decided while the lock is held, so of several simultaneous calls it is true
 * only for the one whose transaction adds the ledger.
 */
export async function ensureLedger(
  tx: Prisma.TransactionClient,
  ids: { workspaceId: string; jobId: string; candidateId: string },
  requirementIds: string[],
): Promise<{ ledgerId: string; created: boolean }> {
  const { workspaceId, jobId, candidateId } = ids;
  // In lower case, because the same UUID in other casing must be the same lock.
  await lockFor(tx, `ledger:${jobId}:${candidateId}`.toLowerCase());
  const existing = await findLedger(tx, workspaceId, jobId, candidateId);
  const ledger = existing ?? { ...(await tx.evidenceLedger.create({ data: ids })), items: [] };
  await addMissingItems(tx, workspaceId, [ledger], requirementIds);
  return { ledgerId: ledger.id, created: !existing };
}

/**
 * Gives every ledger of a job the items it lacks, as for a resume that was uploaded before the
 * job was analyzed. The caller holds the job FOR UPDATE, so no ledger is being added.
 */
export async function completeLedgers(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  jobId: string,
  requirementIds: readonly string[],
): Promise<void> {
  const ledgers = await tx.evidenceLedger.findMany({
    where: { workspaceId, jobId },
    select: { id: true, candidateId: true, items: { select: { requirementId: true } } },
  });
  await addMissingItems(tx, workspaceId, ledgers, requirementIds);
}

export const findLedgerProposals = (
  db: PrismaClient | Prisma.TransactionClient,
  workspaceId: string,
  ledgerId: string,
  reviewStatuses: ReviewStatus[],
) =>
  db.evidenceChangeProposal.findMany({
    where: { workspaceId, ledgerId, reviewStatus: { in: reviewStatuses } },
    orderBy: [{ proposedAt: "asc" }, { id: "asc" }],
  });

export const findEvidenceHistory = (
  prisma: PrismaClient,
  workspaceId: string,
  evidenceItemId: string,
) =>
  prisma.evidenceRevision.findMany({
    where: { workspaceId, evidenceItemId },
    orderBy: { revision: "asc" },
  });
