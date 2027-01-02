import { CandidateSchema, SourceDocumentSchema, type CandidateDetail } from "@hireflow/shared";
import type { Candidate as CandidateRow, PrismaClient } from "../generated/prisma/client.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import {
  findCandidate,
  findCandidates,
  type CandidateWithDetail,
} from "../repositories/candidate.repository.js";
import { AppError } from "../utils/errors.js";
import type { DocumentStorage } from "./document-storage.service.js";
import { toPage, withIsoDates } from "./mapping.js";

export const toCandidate = (row: CandidateRow) => CandidateSchema.parse(withIsoDates(row));

/** The schemas drop the storage path and extracted text, which stay on the server. */
export const toCandidateDetail = (row: CandidateWithDetail): CandidateDetail => ({
  candidate: toCandidate(row),
  documents: row.documents.map((document) => SourceDocumentSchema.parse(withIsoDates(document))),
  jobs: row.ledgers.map(({ job }) => ({ jobId: job.id, title: job.title })),
});

export async function listCandidates(
  prisma: PrismaClient,
  workspaceId: string,
  { limit, ...query }: { limit: number; cursor?: string | undefined; jobId?: string | undefined },
) {
  const rows = await findCandidates(prisma, workspaceId, { ...query, take: limit + 1 });
  return toPage(rows, limit, toCandidate);
}

export async function requireCandidate(
  prisma: PrismaClient,
  workspaceId: string,
  candidateId: string,
): Promise<CandidateWithDetail> {
  const row = await findCandidate(prisma, workspaceId, candidateId);
  if (!row) throw new AppError("NOT_FOUND", "Candidate not found");
  return row;
}

/**
 * Removes the stored files first. If that fails, the records are still there, so
 * the request can be repeated and no file is left without an owner.
 */
export async function deleteCandidate(
  { prisma, storage }: { prisma: PrismaClient; storage: DocumentStorage },
  context: AuditContext,
  candidateId: string,
): Promise<undefined> {
  const { workspaceId } = context;
  const candidate = await requireCandidate(prisma, workspaceId, candidateId);
  const paths = candidate.documents.map((document) => document.storagePath);
  if (paths.length > 0) await storage.remove(paths);
  await prisma.$transaction(async (tx) => {
    await tx.candidate.deleteMany({ where: { id: candidateId, workspaceId } });
    await recordAudit(tx, context, {
      action: "CANDIDATE_DELETED",
      entityType: "CANDIDATE",
      entityId: candidateId,
      summary: "Candidate and all related records deleted",
    });
  });
}
