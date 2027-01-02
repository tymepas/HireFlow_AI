import {
  EvidenceChangeProposalSchema,
  EvidenceItemSchema,
  SourceReferenceSchema,
  type ApproveProposalResponse,
  type EvidenceChangeProposal,
  type ReviewStatus,
  type SourceReference,
} from "@hireflow/shared";
import type {
  EvidenceChangeProposal as ProposalRow,
  EvidenceItem as ItemRow,
  PrismaClient,
} from "../generated/prisma/client.js";
import {
  approveProposal,
  findProposal,
  findProposals,
  findSourceReferences,
  rejectProposal,
  type ProposalReview,
} from "../repositories/evidence.repository.js";
import { AppError } from "../utils/errors.js";

/** Loads every source reference the rows cite, in one query. */
async function loadReferences(
  prisma: PrismaClient,
  workspaceId: string,
  rows: { sourceReferenceIds: string[] }[],
): Promise<Map<string, SourceReference>> {
  const ids = [...new Set(rows.flatMap((row) => row.sourceReferenceIds))];
  const references = await findSourceReferences(prisma, workspaceId, ids);
  return new Map(
    references.map((row) => [
      row.id,
      SourceReferenceSchema.parse({ ...row, createdAt: row.createdAt.toISOString() }),
    ]),
  );
}

/** A missing reference would silently weaken the evidence, so it is an error. */
const pick = (ids: string[], references: Map<string, SourceReference>) =>
  ids.map((id) => {
    const reference = references.get(id);
    if (!reference) throw new Error("A cited source reference could not be loaded");
    return reference;
  });

const toProposal = (row: ProposalRow, references: Map<string, SourceReference>) =>
  EvidenceChangeProposalSchema.parse({
    ...row,
    proposed: {
      state: row.proposedState,
      summary: row.proposedSummary,
      hasConflict: row.proposedHasConflict,
      conflictExplanation: row.proposedConflictExplanation,
      sources: pick(row.sourceReferenceIds, references),
    },
    proposedAt: row.proposedAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
  });

const toItem = (row: ItemRow, references: Map<string, SourceReference>) =>
  EvidenceItemSchema.parse({
    ...row,
    sources: pick(row.sourceReferenceIds, references),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

export interface ProposalQuery {
  limit: number;
  cursor?: string | undefined;
  candidateId?: string | undefined;
  jobId?: string | undefined;
  reviewStatus?: ReviewStatus | undefined;
}

export async function listProposals(
  prisma: PrismaClient,
  workspaceId: string,
  { limit, ...query }: ProposalQuery,
) {
  // One extra row shows whether there is another page.
  const rows = await findProposals(prisma, workspaceId, { ...query, take: limit + 1 });
  const page = rows.slice(0, limit);
  const references = await loadReferences(prisma, workspaceId, page);
  return {
    items: page.map((row) => toProposal(row, references)),
    nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getProposal(
  prisma: PrismaClient,
  workspaceId: string,
  proposalId: string,
): Promise<EvidenceChangeProposal> {
  const row = await findProposal(prisma, workspaceId, proposalId);
  if (!row) throw new AppError("NOT_FOUND", "Proposal not found");
  return toProposal(row, await loadReferences(prisma, workspaceId, [row]));
}

export async function approve(
  prisma: PrismaClient,
  review: ProposalReview,
): Promise<ApproveProposalResponse> {
  const { proposal, item, ledgerVersion } = await approveProposal(prisma, review);
  const references = await loadReferences(prisma, review.workspaceId, [proposal, item]);
  return {
    proposal: toProposal(proposal, references),
    item: toItem(item, references),
    ledgerVersion,
  };
}

export async function reject(
  prisma: PrismaClient,
  review: ProposalReview,
): Promise<EvidenceChangeProposal> {
  const row = await rejectProposal(prisma, review);
  return toProposal(row, await loadReferences(prisma, review.workspaceId, [row]));
}
