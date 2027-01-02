import { createHash } from "node:crypto";
import {
  JobRequirementSchema,
  JobSchema,
  type CreateJobRequest,
  type Job,
  type JobDetail,
} from "@hireflow/shared";
import type { PrismaClient } from "../generated/prisma/client.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import { lockFor } from "../repositories/candidate.repository.js";
import {
  findJobs,
  findJobWithRequirements,
  insertJob,
  type JobWithRequirements,
} from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { toPage, withIsoDates } from "./mapping.js";

/**
 * The ID of the job that a key creates, so that the job itself is the record of the key. It
 * also depends on the user and the workspace: nobody can choose an ID, or find out with a key
 * whether someone else's job exists.
 *
 * All three are UUIDs, which mean the same in any letter casing, so the casing must not
 * change the ID. PostgreSQL finds the same workspace for each of them.
 */
function jobIdFor({ workspaceId, userId }: AuditContext, idempotencyKey: string): string {
  const bytes = createHash("sha256")
    .update(["create-job", workspaceId, userId, idempotencyKey].join(":").toLowerCase())
    .digest()
    .subarray(0, 16);
  // A version 8 UUID, the version for IDs that an application derives itself.
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x80, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/**
 * Saves a job and its audit event together or not at all. Two jobs may be identical,
 * because one description can be used for several openings. Only a repeated
 * `idempotencyKey` means the same job, which is then returned as it is now.
 */
export async function createJob(
  prisma: PrismaClient,
  context: AuditContext,
  input: CreateJobRequest,
): Promise<Job> {
  const { workspaceId } = context;
  const id = input.idempotencyKey && jobIdFor(context, input.idempotencyKey);
  const row = await prisma.$transaction(async (tx) => {
    if (id) {
      // A repeat that arrives while the first request is being saved waits for it.
      await lockFor(tx, `create-job:${id}`);
      const existing = await tx.job.findFirst({ where: { id, workspaceId } });
      if (existing) {
        const isRepeat = (["title", "department", "location", "description"] as const).every(
          (field) => existing[field] === input[field],
        );
        if (isRepeat) return existing;
        throw new AppError("CONFLICT", "This idempotency key was used for a job with other details");
      }
    }
    const job = await insertJob(tx, workspaceId, input, id);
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

export const toJobDetail = (row: JobWithRequirements): JobDetail => ({
  job: JobSchema.parse(withIsoDates(row)),
  requirements: row.requirements.map((item) => JobRequirementSchema.parse(withIsoDates(item))),
});

export async function getJob(
  prisma: PrismaClient,
  workspaceId: string,
  jobId: string,
): Promise<JobDetail> {
  const row = await findJobWithRequirements(prisma, workspaceId, jobId);
  if (!row) throw new AppError("NOT_FOUND", "Job not found");
  return toJobDetail(row);
}
