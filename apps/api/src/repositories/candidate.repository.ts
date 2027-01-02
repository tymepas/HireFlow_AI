import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

const detail = {
  documents: { where: { kind: "RESUME" as const }, orderBy: { createdAt: "asc" as const } },
  ledgers: {
    include: { job: { select: { id: true, title: true } } },
    orderBy: { createdAt: "asc" as const },
  },
} satisfies Prisma.CandidateInclude;

export const findCandidate = (
  db: PrismaClient | Prisma.TransactionClient,
  workspaceId: string,
  candidateId: string,
) => db.candidate.findFirst({ where: { id: candidateId, workspaceId }, include: detail });
export type CandidateWithDetail = NonNullable<Awaited<ReturnType<typeof findCandidate>>>;

export const findCandidates = (
  prisma: PrismaClient,
  workspaceId: string,
  query: { take: number; cursor?: string | undefined; jobId?: string | undefined },
) =>
  prisma.candidate.findMany({
    where: { workspaceId, ...(query.jobId ? { ledgers: { some: { jobId: query.jobId } } } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: query.take,
    ...(query.cursor ? { cursor: { id: query.cursor, workspaceId }, skip: 1 } : {}),
  });

/** A candidate whose resume has exactly the same contents. */
export const findCandidateByResume = async (
  db: PrismaClient | Prisma.TransactionClient,
  workspaceId: string,
  sha256: string,
) => {
  const document = await db.sourceDocument.findFirst({
    where: { workspaceId, sha256, kind: "RESUME" },
    select: { candidateId: true },
  });
  return document?.candidateId ? findCandidate(db, workspaceId, document.candidateId) : null;
};

/** After this, a run that never finished (for example after a crash) may be taken over. */
const ABANDONED_AFTER_MS = 5 * 60_000;

/**
 * Starts processing, unless another run is active. Of two simultaneous calls,
 * only one returns true.
 */
export async function claimResume(
  prisma: PrismaClient,
  workspaceId: string,
  documentId: string,
): Promise<boolean> {
  const { count } = await prisma.sourceDocument.updateMany({
    where: {
      id: documentId,
      workspaceId,
      OR: [
        { status: { in: ["UPLOADED", "FAILED"] } },
        { status: "PROCESSING", updatedAt: { lt: new Date(Date.now() - ABANDONED_AFTER_MS) } },
      ],
    },
    data: { status: "PROCESSING" },
  });
  return count === 1;
}

/** Waits for other transactions that hold the same key. Released on commit. */
export const lockFor = (tx: Prisma.TransactionClient, key: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
