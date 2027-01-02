import type {
  ApproveProposalResponse,
  EvidenceChangeProposal,
  ReviewStatus,
} from "@hireflow/shared";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  approveProposal,
  findProposal,
  findProposals,
  rejectProposal,
  type ProposalReview,
} from "../repositories/evidence.repository.js";
import { AppError } from "../utils/errors.js";
import { loadReferences, toItem, toProposal } from "./evidence-mapper.js";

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
