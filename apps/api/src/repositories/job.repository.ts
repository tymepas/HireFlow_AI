import type { PrismaClient } from "../generated/prisma/client.js";

/** Reads only. Creating and analyzing jobs belongs to the job feature. */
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
