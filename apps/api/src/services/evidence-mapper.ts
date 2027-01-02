import {
  EvidenceChangeProposalSchema,
  EvidenceItemSchema,
  EvidenceLedgerSchema,
  EvidenceRevisionSchema,
  SourceReferenceSchema,
  type SourceReference,
} from "@hireflow/shared";
import type {
  EvidenceChangeProposal as ProposalRow,
  EvidenceItem as ItemRow,
  EvidenceLedger as LedgerRow,
  EvidenceRevision as RevisionRow,
  Prisma,
  PrismaClient,
} from "../generated/prisma/client.js";
import { findSourceReferences } from "../repositories/evidence.repository.js";

/** Loads every source reference the rows cite, in one query. */
export async function loadReferences(
  prisma: PrismaClient | Prisma.TransactionClient,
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

export const toProposal = (row: ProposalRow, references: Map<string, SourceReference>) =>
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

export const toItem = (row: ItemRow, references: Map<string, SourceReference>) =>
  EvidenceItemSchema.parse({
    ...row,
    sources: pick(row.sourceReferenceIds, references),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

export const toRevision = (row: RevisionRow, references: Map<string, SourceReference>) =>
  EvidenceRevisionSchema.parse({
    ...row,
    sources: pick(row.sourceReferenceIds, references),
    createdAt: row.createdAt.toISOString(),
  });

export const toLedger = (
  row: LedgerRow & { items: ItemRow[] },
  references: Map<string, SourceReference>,
) =>
  EvidenceLedgerSchema.parse({
    ...row,
    items: row.items.map((item) => toItem(item, references)),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
