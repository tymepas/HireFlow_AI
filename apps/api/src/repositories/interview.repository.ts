import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

type Db = PrismaClient | Prisma.TransactionClient;

const names = {
  ledger: {
    select: {
      jobId: true,
      candidateId: true,
      job: { select: { title: true } },
      candidate: { select: { displayName: true } },
    },
  },
} satisfies Prisma.InterviewSessionInclude;

const detail = {
  ...names,
  questions: { orderBy: { position: "asc" as const } },
  notes: { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] },
  reports: {
    select: { id: true, ledgerVersion: true, createdAt: true },
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
  },
} satisfies Prisma.InterviewSessionInclude;

export const findInterview = (db: Db, workspaceId: string, sessionId: string) =>
  db.interviewSession.findFirst({ where: { id: sessionId, workspaceId }, include: detail });
export type InterviewWithDetail = NonNullable<Awaited<ReturnType<typeof findInterview>>>;

export const findInterviews = (
  prisma: PrismaClient,
  workspaceId: string,
  query: {
    take: number;
    cursor?: string | undefined;
    candidateId?: string | undefined;
    jobId?: string | undefined;
  },
) =>
  prisma.interviewSession.findMany({
    where: {
      workspaceId,
      ledger: {
        ...(query.candidateId ? { candidateId: query.candidateId } : {}),
        ...(query.jobId ? { jobId: query.jobId } : {}),
      },
    },
    include: names,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: query.take,
    ...(query.cursor ? { cursor: { id: query.cursor, workspaceId }, skip: 1 } : {}),
  });
export type InterviewWithNames = Awaited<ReturnType<typeof findInterviews>>[number];
