import {
  ANALYSIS_ABANDONED_AFTER_MS,
  type AnalyzeJobRequest,
  type CreateJobRequest,
} from "@hireflow/shared";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { AppError } from "../utils/errors.js";

/**
 * Adds a job that has not been analyzed yet, in the caller's transaction. The database
 * chooses the ID when none is given.
 */
export const insertJob = (
  tx: Prisma.TransactionClient,
  workspaceId: string,
  { title, department, location, description }: CreateJobRequest,
  id?: string,
) =>
  tx.job.create({
    data: {
      ...(id ? { id } : {}),
      workspaceId,
      title,
      department,
      location,
      description,
      status: "DRAFT",
    },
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

export const findJobWithRequirements = (
  db: PrismaClient | Prisma.TransactionClient,
  workspaceId: string,
  jobId: string,
) =>
  db.job.findFirst({
    where: { id: jobId, workspaceId },
    include: { requirements: { orderBy: { position: "asc" } } },
  });
export type JobWithRequirements = NonNullable<Awaited<ReturnType<typeof findJobWithRequirements>>>;

/**
 * Locks a job in the caller's transaction, and then reads its status and the requirements it
 * has now. They stay valid until the transaction ends, so a ledger can refer to them. Null
 * when the job does not exist.
 *
 * FOR SHARE, because uploads to one job need not wait for each other. It does wait for
 * everything that changes the job: the claim of an analysis, the end of one, which replaces
 * requirements, an approval and a deletion. Those wait for it too, and then see the ledger.
 */
export async function lockJobForLedger(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  jobId: string,
) {
  await tx.$queryRaw`
    SELECT id FROM jobs
    WHERE id = ${jobId}::uuid AND workspace_id = ${workspaceId}::uuid FOR SHARE`;
  // A query of its own: one that had to wait for the lock could still return old requirements.
  return tx.job.findFirst({
    where: { id: jobId, workspaceId },
    select: {
      status: true,
      requirements: { select: { id: true }, orderBy: { position: "asc" } },
    },
  });
}

/** Proves which analysis a job is in. Another one that takes over has a later time. */
export interface AnalysisClaim {
  workspaceId: string;
  jobId: string;
  /** Also the job's `updatedAt` for as long as this analysis owns it. */
  claimedAt: Date;
  /** The unapproved requirements that the result replaces. Empty for a first analysis. */
  replaces: readonly string[];
}

/** Whether evidence, its history, an interview question or a source depends on a requirement. */
const areRequirementsInUse = async (
  tx: Prisma.TransactionClient,
  workspaceId: string,
  jobId: string,
) =>
  (await tx.jobRequirement.count({
    where: {
      jobId,
      workspaceId,
      OR: [
        { evidence: { some: {} } },
        { questions: { some: {} } },
        { sourceReferences: { some: {} } },
      ],
    },
  })) > 0;

const IN_USE =
  "Evidence or interview questions depend on this job's requirements, so they are not replaced";

const owned = ({ workspaceId, jobId, claimedAt }: AnalysisClaim) => ({
  id: jobId,
  workspaceId,
  status: "ANALYZING" as const,
  updatedAt: claimedAt,
});

/** Why this request may not replace the requirements that the job has now, or null. */
async function refusalOf(
  tx: Prisma.TransactionClient,
  { workspaceId, id: jobId, requirements }: JobWithRequirements,
  { replaceUnapproved, requirementIds }: AnalyzeJobRequest,
): Promise<string | null> {
  if (requirements.length > 0 && !replaceUnapproved) return "This job already has requirements";
  const shown = new Set(requirementIds);
  if (shown.size !== requirements.length || !requirements.every(({ id }) => shown.has(id))) {
    return "This job's requirements are not the ones this request refers to. Reload the job first";
  }
  return requirements.length > 0 && (await areRequirementsInUse(tx, workspaceId, jobId)) ? IN_USE : null;
}

/**
 * Starts an analysis, unless another one is active. Of two simultaneous calls, only one
 * gets a claim. The job is returned as it was claimed: if its text changes after that, so
 * does `updatedAt`, and the claim no longer holds.
 *
 * Throws CONFLICT when the job has requirements, unless `replaceUnapproved` is set,
 * `requirementIds` names exactly them and nothing depends on them. A READY job is never
 * claimed, so approved ones are safe.
 *
 * A refused call leaves the job as it was, with one exception: if its last analysis was
 * abandoned, the job goes back to DRAFT. Otherwise nothing would ever end that analysis.
 */
export async function claimAnalysis(
  prisma: PrismaClient,
  workspaceId: string,
  jobId: string,
  request: AnalyzeJobRequest,
): Promise<{ claim: AnalysisClaim; job: JobWithRequirements } | null> {
  const result = await prisma.$transaction(async (tx) => {
    const claimedAt = new Date();
    const take = async (where: Prisma.JobWhereInput) => {
      const { count } = await tx.job.updateMany({
        where: { ...where, id: jobId, workspaceId },
        data: { status: "ANALYZING", updatedAt: claimedAt },
      });
      return count > 0;
    };
    // Two updates, to know which of them it was. Each one checks the job and locks it.
    const wasAbandoned = await take({
      status: "ANALYZING",
      updatedAt: { lt: new Date(claimedAt.getTime() - ANALYSIS_ABANDONED_AFTER_MS) },
    });
    if (!wasAbandoned && !(await take({ status: { in: ["DRAFT", "FAILED"] } }))) return null;
    // Read after the update, which locks the job. While a recent analysis is being saved the
    // job still looks ANALYZING, so the update matches nothing and does not wait. It waits
    // only for an abandoned one that is being saved after all, and then checks the job again.
    const job = await findJobWithRequirements(tx, workspaceId, jobId);
    if (!job) return null;
    // These are the requirements that `completeAnalysis` replaces, and it checks them again.
    const claim = { workspaceId, jobId, claimedAt, replaces: job.requirements.map(({ id }) => id) };
    const refusal = await refusalOf(tx, job, request);
    if (refusal === null) return { claim, job };
    // Throwing in here takes the claim back.
    if (!wasAbandoned) throw new AppError("CONFLICT", refusal);
    // Returning commits this. Only the claim above can match, and its lock is still held.
    await tx.job.updateMany({ where: owned(claim), data: { status: "DRAFT" } });
    return { refusal };
  });
  if (result?.refusal !== undefined) throw new AppError("CONFLICT", result.refusal);
  return result;
}

/**
 * Ends an analysis and saves its requirements, in the caller's transaction. Throws, so that
 * nothing is saved, when the analysis no longer owns the job or when the job's requirements
 * are not the ones it had at the claim.
 */
export async function completeAnalysis(
  tx: Prisma.TransactionClient,
  claim: AnalysisClaim,
  requirements: Prisma.JobRequirementCreateManyInput[],
): Promise<void> {
  const { workspaceId, jobId, replaces } = claim;
  // Stronger than the lock of an update: this one also waits for transactions that are
  // adding a requirement or a ledger to the job, and holds up new ones until the end.
  const jobs = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM jobs
    WHERE id = ${jobId}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
  if (jobs.length === 0) throw new AppError("NOT_FOUND", "Job not found");
  const { count } = await tx.job.updateMany({ where: owned(claim), data: { status: "DRAFT" } });
  if (count === 0) {
    throw new AppError("CONFLICT", "The job changed during the analysis, so the result was not saved");
  }

  // Locked too, because evidence refers to a requirement without locking the job.
  const current = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM job_requirements
    WHERE job_id = ${jobId}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
  if (current.length !== replaces.length || !current.every(({ id }) => replaces.includes(id))) {
    throw new AppError(
      "CONFLICT",
      "The job's requirements changed during the analysis, so the result was not saved",
    );
  }
  if (replaces.length > 0) {
    if (await areRequirementsInUse(tx, workspaceId, jobId)) throw new AppError("CONFLICT", IN_USE);
    await tx.jobRequirement.deleteMany({ where: { jobId, workspaceId } });
  }
  await tx.jobRequirement.createMany({ data: requirements });
}

/**
 * Ends an analysis that saved nothing. Does nothing when it no longer owns the job. A job
 * that still has requirements goes back to DRAFT, because those can still be approved.
 */
export async function failAnalysis(prisma: PrismaClient, claim: AnalysisClaim): Promise<void> {
  const { count } = await prisma.job.updateMany({
    where: { ...owned(claim), requirements: { some: {} } },
    data: { status: "DRAFT" },
  });
  if (count === 0) {
    await prisma.job.updateMany({ where: owned(claim), data: { status: "FAILED" } });
  }
}
