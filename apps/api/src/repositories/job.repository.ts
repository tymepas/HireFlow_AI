import type { CreateJobRequest } from "@hireflow/shared";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

/** Adds a job that has not been analyzed yet, in the caller's transaction. */
export const insertJob = (
  tx: Prisma.TransactionClient,
  workspaceId: string,
  { title, department, location, description }: CreateJobRequest,
) =>
  tx.job.create({
    data: { workspaceId, title, department, location, description, status: "DRAFT" },
  });

export const findJobs = (
  prisma: PrismaClient,
  workspaceId: string,
  { take, cursor }: { take: number; cursor?: string | undefined },
) =>
  prisma.job.findMany({
    where: { workspaceId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    ...(cursor ? { cursor: { id: cursor, workspaceId }, skip: 1 } : {}),
  });

export const findJobWithRequirements = (prisma: PrismaClient, workspaceId: string, jobId: string) =>
  prisma.job.findFirst({
    where: { id: jobId, workspaceId },
    include: { requirements: { orderBy: { position: "asc" } } },
  });
export type JobWithRequirements = NonNullable<Awaited<ReturnType<typeof findJobWithRequirements>>>;
