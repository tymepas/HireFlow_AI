import { randomUUID } from "node:crypto";
import {
  ANALYSIS_DEADLINE_MS,
  type AnalyzeJobRequest,
  type JobAnalysisResponse,
} from "@hireflow/shared";
import { jdAnalyzerAgent } from "../agents/contracts.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Orchestrator } from "../orchestration/orchestrator.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import {
  claimAnalysis,
  completeAnalysis,
  failAnalysis,
  findJobWithRequirements,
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
 * Extracts a job's requirements and leaves the job a DRAFT: only a recruiter can approve
 * them. A failed analysis saves nothing and can be repeated, and so can one that found
 * nothing. Requirements are replaced only on request, and only the ones that the request
 * names. Never once they are approved, or once evidence or an interview question depends
 * on them.
 */
export async function analyzeJob(
  { prisma, orchestrator }: { prisma: PrismaClient; orchestrator: Orchestrator },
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
    // Best effort: if this fails too, the analysis counts as abandoned after a while. It
    // does nothing once the result is saved or another analysis has taken over.
    await failAnalysis(prisma, claim).catch(() => undefined);
    throw error;
  }
}
