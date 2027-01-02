import { randomUUID } from "node:crypto";
import {
  ANALYSIS_DEADLINE_MS,
  type AnalyzeJobRequest,
  type JobAnalysisResponse,
} from "@hireflow/shared";
import type { Logger } from "pino";
import { jdAnalyzerAgent } from "../agents/contracts.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Orchestrator } from "../orchestration/orchestrator.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import {
  claimAnalysis,
  completeAnalysis,
  failAnalysis,
  findJobWithRequirements,
  type AnalysisClaim,
  type JobWithRequirements,
} from "../repositories/job.repository.js";
import { withDeadline } from "../utils/deadline.js";
import { AppError } from "../utils/errors.js";
import { toJobDetail } from "./job.service.js";
import { groundRequirements } from "./requirement-grounding.js";

/**
 * Says why a job cannot be analyzed, before anything is changed. Leaves an ANALYZING job to
 * the claim, which alone can tell whether that analysis was abandoned, and then ends it.
 */
function assertCanAnalyze(
  { status, requirements }: JobWithRequirements,
  { replaceUnapproved }: AnalyzeJobRequest,
): void {
  if (requirements.length > 0 && !replaceUnapproved && status !== "ANALYZING") {
    throw new AppError(
      "CONFLICT",
      "This job already has requirements. Evidence may depend on them, so they are not replaced",
    );
  }
  if (status === "READY" || status === "ARCHIVED") {
    throw new AppError("CONFLICT", `A job that is ${status} cannot be analyzed`);
  }
}

async function requireJob(prisma: PrismaClient, workspaceId: string, jobId: string) {
  const job = await findJobWithRequirements(prisma, workspaceId, jobId);
  if (!job) throw new AppError("NOT_FOUND", "Job not found");
  return job;
}

const describe = (found: number, discarded: number, replaced: number) =>
  `The JD Analyzer found ${found} ${found === 1 ? "requirement" : "requirements"} in the job description` +
  (discarded > 0 ? `, and ${discarded} more ${discarded === 1 ? "was" : "were"} discarded` : "") +
  (replaced > 0 ? `. Replaced ${replaced} that nobody had approved` : "");

/**
 * Why an analysis failed, in fixed words that depend only on the error's code. Never its
 * message, which can hold what the AI service answered or what the job description says.
 */
function failureReason(error: unknown): string {
  switch (error instanceof AppError ? error.code : undefined) {
    case "AI_UNAVAILABLE":
      return "The AI service was unavailable or took too long";
    case "AI_INVALID_OUTPUT":
      return "The AI service gave no usable answer";
    case "CONFLICT":
      return "The job, or what depends on it, changed meanwhile";
    default:
      return "Something unexpected went wrong";
  }
}

/**
 * Ends a failed analysis and records it, together or not at all. Does nothing once the
 * result is saved or another analysis has taken over. Never throws, because the caller has to
 * report the error that made the analysis fail. If this fails too, the job stays ANALYZING,
 * and the analysis counts as abandoned after a while.
 */
async function recordFailure(
  { prisma, logger }: { prisma: PrismaClient; logger: Logger },
  context: AuditContext,
  claim: AnalysisClaim,
  error: unknown,
): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      const status = await failAnalysis(tx, claim);
      if (!status) return;
      // By the recruiter who asked for it, like JOB_ANALYZED.
      await recordAudit(tx, context, {
        action: "JOB_ANALYSIS_FAILED",
        entityType: "JOB",
        entityId: claim.jobId,
        summary:
          `The analysis of the job description failed. ${failureReason(error)}` +
          (status === "DRAFT" ? ". The job kept its requirements" : ""),
      });
    });
  } catch (failure) {
    // Without its message, which may hold user data.
    logger.error(
      {
        requestId: context.requestId,
        jobId: claim.jobId,
        errorName: failure instanceof Error ? failure.name : typeof failure,
      },
      "could not record a failed analysis",
    );
  }
}

/**
 * Extracts a job's requirements and leaves the job a DRAFT: only a recruiter can approve
 * them. A failed analysis saves nothing and can be repeated, and so can one that found
 * nothing. Requirements are replaced only on request, and only the ones that the request
 * names. Never once they are approved, or once evidence or an interview question depends
 * on them.
 */
export async function analyzeJob(
  { prisma, orchestrator, logger }: { prisma: PrismaClient; orchestrator: Orchestrator; logger: Logger },
  context: AuditContext,
  jobId: string,
  request: AnalyzeJobRequest,
): Promise<JobAnalysisResponse> {
  const { workspaceId, requestId } = context;
  assertCanAnalyze(await requireJob(prisma, workspaceId, jobId), request);
  const claimed = await claimAnalysis(prisma, workspaceId, jobId, request);
  if (!claimed) {
    // It was deleted, archived or claimed since it was read.
    assertCanAnalyze(await requireJob(prisma, workspaceId, jobId), request);
    throw new AppError(
      "CONFLICT",
      "This job cannot be analyzed right now. It may have changed, or an analysis may be running",
    );
  }
  // The text as it was claimed, not as it was read before that.
  const { claim, job } = claimed;

  try {
    // Outside any transaction, because a live model can take minutes.
    const { data } = await withDeadline(
      ANALYSIS_DEADLINE_MS,
      () => new AppError("AI_UNAVAILABLE", "The AI service took too long. Try again later"),
      (signal) =>
        orchestrator.run(
          jdAnalyzerAgent,
          { jobId, title: job.title, description: job.description },
          { requestId, signal },
        ),
    );
    const { requirements, discarded, invented, discardedSources } = groundRequirements(
      data.requirements,
      job.description,
    );
    // Not the same as a description that asks for nothing: this answer cannot be trusted.
    if (requirements.length === 0 && invented > 0) {
      throw new AppError("AI_INVALID_OUTPUT", "The AI service returned nothing the description supports");
    }
    if (requirements.length === 0 && claim.replaces.length > 0) {
      throw new AppError("AI_INVALID_OUTPUT", "The analysis found nothing, so the requirements were kept");
    }

    const saved = await prisma.$transaction(async (tx) => {
      await completeAnalysis(
        tx,
        claim,
        requirements.map((item, position) => ({ ...item, id: randomUUID(), workspaceId, jobId, position })),
      );
      // By the recruiter who asked for it, like every other event that a person starts.
      await recordAudit(tx, context, {
        action: "JOB_ANALYZED",
        entityType: "JOB",
        entityId: jobId,
        summary: describe(requirements.length, discarded, claim.replaces.length),
      });
      return findJobWithRequirements(tx, workspaceId, jobId);
    });
    if (!saved) throw new AppError("NOT_FOUND", "Job not found");
    return { ...toJobDetail(saved), discarded, discardedSources };
  } catch (error) {
    await recordFailure({ prisma, logger }, context, claim, error);
    throw error;
  }
}
