import {
  JobRequirementSchema,
  JobSchema,
  type CreateJobRequest,
  type Job,
  type JobDetail,
} from "@hireflow/shared";
import type { PrismaClient } from "../generated/prisma/client.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import { findJobs, findJobWithRequirements, insertJob } from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { toPage, withIsoDates } from "./mapping.js";

/**
 * Saves a job and its audit event together or not at all. Two jobs may be identical,
 * because one description can be used for several openings.
 */
export async function createJob(
  prisma: PrismaClient,
  context: AuditContext,
  input: CreateJobRequest,
): Promise<Job> {
  const row = await prisma.$transaction(async (tx) => {
    const job = await insertJob(tx, context.workspaceId, input);
    await recordAudit(tx, context, {
      action: "JOB_CREATED",
      entityType: "JOB",
      entityId: job.id,
      summary: "Job created from a pasted description",
    });
    return job;
  });
  return JobSchema.parse(withIsoDates(row));
}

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
