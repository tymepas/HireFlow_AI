import type { PrismaClient } from "../generated/prisma/client.js";

/**
 * A recruiter has approved a job's requirements only when the job is READY. Those of any
 * other job are still the AI's wording, so they must not reach a question or an answer.
 */
const approved = { status: "READY" } as const;

/** The approved wording of the requirements in scope. Empty for a job that is not READY. */
export const findRequirementTexts = (
  prisma: PrismaClient,
  workspaceId: string,
  jobId: string | null,
) =>
  prisma.jobRequirement.findMany({
    where: { workspaceId, job: { workspaceId, ...approved }, ...(jobId ? { jobId } : {}) },
    orderBy: [{ createdAt: "asc" }, { position: "asc" }],
    select: { label: true, description: true },
  });

/**
 * Everything a question can be answered from, for one workspace and, if given, one
 * job. Read-only. Waiting suggestions are counted but never loaded, so they cannot
 * end up in an answer. `total` and `unread` count the whole pool, however few
 * candidates are loaded.
 *
 * Candidates of a job that is not READY are still in the pool, because their resumes do not
 * depend on its requirements. Its ledger entries and suggestions are left out.
 */
export async function loadCandidatePool(
  prisma: PrismaClient,
  workspaceId: string,
  jobId: string | null,
  { take, onlyUnread }: { take: number; onlyUnread: boolean },
) {
  const ledgerScope = { workspaceId, ...(jobId ? { jobId } : {}) };
  const approvedLedgers = { ...ledgerScope, job: { workspaceId, ...approved } };
  const waiting = {
    workspaceId,
    reviewStatus: "proposed" as const,
    evidenceItem: { ledger: approvedLedgers },
  };
  const everyone = { workspaceId, ...(jobId ? { ledgers: { some: ledgerScope } } : {}) };
  const notRead = { ...everyone, status: { not: "READY" as const } };
  const [candidates, total, unread, suggestions, suggestedConflicts] = await Promise.all([
    prisma.candidate.findMany({
      where: onlyUnread ? notRead : everyone,
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take,
      select: {
        id: true,
        displayName: true,
        status: true,
        documents: {
          where: { kind: "RESUME", status: "READY" },
          orderBy: { createdAt: "asc" },
          select: { id: true, mimeType: true, extractedText: true },
        },
        ledgers: {
          where: approvedLedgers,
          orderBy: { createdAt: "asc" },
          select: {
            job: { select: { id: true, title: true } },
            items: {
              orderBy: { requirement: { position: "asc" } },
              include: { requirement: { select: { id: true, label: true } } },
            },
          },
        },
      },
    }),
    prisma.candidate.count({ where: everyone }),
    prisma.candidate.count({ where: notRead }),
    prisma.evidenceChangeProposal.count({ where: waiting }),
    prisma.evidenceChangeProposal.count({ where: { ...waiting, proposedHasConflict: true } }),
  ]);
  return { candidates, total, unread, suggestions, suggestedConflicts };
}
export type CandidatePool = Awaited<ReturnType<typeof loadCandidatePool>>;
export type PoolCandidate = CandidatePool["candidates"][number];
