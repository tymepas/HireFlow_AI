import { JobRequirementSchema, JobSchema, type JobDetail } from "@hireflow/shared";
import type { PrismaClient } from "../generated/prisma/client.js";
import { findJobs, findJobWithRequirements } from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { toPage, withIsoDates } from "./mapping.js";

export async function listJobs(
  prisma: PrismaClient,
  workspaceId: string,
  { limit, cursor }: { limit: number; cursor?: string | undefined },
) {
  const rows = await findJobs(prisma, workspaceId, { take: limit + 1, cursor });
  return toPage(rows, limit, (row) => JobSchema.parse(withIsoDates(row)));
}

export async function getJob(
  prisma: PrismaClient,
  workspaceId: string,
  jobId: string,
): Promise<JobDetail> {
  const row = await findJobWithRequirements(prisma, workspaceId, jobId);
  if (!row) throw new AppError("NOT_FOUND", "Job not found");
  return {
    job: JobSchema.parse(withIsoDates(row)),
    requirements: row.requirements.map((item) => JobRequirementSchema.parse(withIsoDates(item))),
  };
}
