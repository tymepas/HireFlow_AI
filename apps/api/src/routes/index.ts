import { endpoints, type EndpointContract } from "@hireflow/shared";
import { Router } from "express";
import type { Logger } from "pino";
import type { Env } from "../schemas/env.js";
import { listAuditEvents } from "../services/audit.service.js";
import { queryCandidates } from "../services/candidate-query.service.js";
import * as candidates from "../services/candidate.service.js";
import { getCurrentUser } from "../services/current-user.service.js";
import * as evidence from "../services/evidence-mapping.service.js";
import * as review from "../services/evidence-review.service.js";
import { getHealth } from "../services/health.service.js";
import * as interviews from "../services/interview.service.js";
import { analyzeJob } from "../services/job-analysis.service.js";
import { approveRequirements } from "../services/job-approval.service.js";
import * as jobs from "../services/job.service.js";
import { createReport, getReport } from "../services/report.service.js";
import { processCandidate } from "../services/resume-processing.service.js";
import { uploadResumes } from "../services/resume-upload.service.js";
import { AppError } from "../utils/errors.js";
import { mountEndpoint, type Backend, type EndpointHandler } from "./endpoint.js";

export type { Backend } from "./endpoint.js";

export function createApiRouter(env: Env, logger: Logger, backend?: Backend): Router {
  const router = Router();
  const mount = <const C extends EndpointContract>(contract: C, handler: EndpointHandler<C>) =>
    mountEndpoint(router, backend, contract, handler);

  mount(endpoints.getHealth, () => getHealth(env));

  if (backend) {
    const { prisma } = backend;
    mount(endpoints.getCurrentUser, ({ user }) => getCurrentUser(prisma, user));

    mount(endpoints.createJob, ({ workspaceId, user, requestId, body }) =>
      jobs.createJob(prisma, { workspaceId, userId: user.id, requestId }, body),
    );
    mount(endpoints.listJobs, ({ workspaceId, query }) => jobs.listJobs(prisma, workspaceId, query));
    mount(endpoints.getJob, ({ workspaceId, params }) =>
      jobs.getJob(prisma, workspaceId, params.jobId),
    );
    mount(endpoints.analyzeJob, ({ workspaceId, user, requestId, params, body }) =>
      analyzeJob(
        { ...backend, logger },
        { workspaceId, userId: user.id, requestId },
        params.jobId,
        body,
      ),
    );
    // The only way for a job to become READY.
    mount(endpoints.approveRequirements, ({ workspaceId, user, requestId, params, body }) =>
      approveRequirements(prisma, { workspaceId, userId: user.id, requestId }, params.jobId, body),
    );

    mount(endpoints.uploadResumes, ({ workspaceId, user, requestId, params, files, signal }) =>
      uploadResumes(
        { ...backend, logger },
        { workspaceId, userId: user.id, requestId },
        params.jobId,
        files,
        signal,
      ),
    );
    mount(endpoints.listCandidates, ({ workspaceId, query }) =>
      candidates.listCandidates(prisma, workspaceId, query),
    );
    mount(endpoints.getCandidate, async ({ workspaceId, params }) =>
      candidates.toCandidateDetail(
        await candidates.requireCandidate(prisma, workspaceId, params.candidateId),
      ),
    );
    mount(endpoints.processCandidate, ({ workspaceId, user, requestId, params }) =>
      processCandidate(backend, { workspaceId, userId: user.id, requestId }, params.candidateId),
    );
    mount(endpoints.deleteCandidate, ({ workspaceId, user, requestId, params }) =>
      candidates.deleteCandidate(
        backend,
        { workspaceId, userId: user.id, requestId },
        params.candidateId,
      ),
    );

    mount(endpoints.mapEvidence, ({ workspaceId, user, requestId, params }) =>
      evidence.mapEvidence(
        backend,
        { workspaceId, userId: user.id, requestId },
        params.jobId,
        params.candidateId,
      ),
    );
    mount(endpoints.getLedger, ({ workspaceId, params }) =>
      evidence.getLedger(prisma, workspaceId, params.jobId, params.candidateId),
    );
    mount(endpoints.getEvidenceHistory, ({ workspaceId, params }) =>
      evidence.getEvidenceHistory(prisma, workspaceId, params.evidenceItemId),
    );

    mount(endpoints.listInterviews, ({ workspaceId, query }) =>
      interviews.listInterviews(prisma, workspaceId, query),
    );
    mount(endpoints.createInterview, ({ workspaceId, user, requestId, body }) =>
      interviews.createInterview(prisma, { workspaceId, userId: user.id, requestId }, body),
    );
    mount(endpoints.getInterview, ({ workspaceId, params }) =>
      interviews.getInterview(prisma, workspaceId, params.sessionId),
    );
    mount(endpoints.generateQuestions, ({ workspaceId, user, requestId, params, body }) =>
      interviews.generateQuestions(
        backend,
        { workspaceId, userId: user.id, requestId },
        params.sessionId,
        body.count,
      ),
    );
    mount(endpoints.addNote, ({ workspaceId, user, requestId, params, body }) =>
      interviews.addNote(
        prisma,
        { workspaceId, userId: user.id, requestId },
        params.sessionId,
        body,
      ),
    );
    mount(endpoints.proposeEvidenceFromNotes, ({ workspaceId, user, requestId, params, body }) =>
      interviews.proposeEvidence(
        backend,
        { workspaceId, userId: user.id, requestId },
        params.sessionId,
        body.noteIds,
      ),
    );
    mount(endpoints.generateFollowUps, ({ workspaceId, user, requestId, params, body }) =>
      interviews.generateFollowUps(
        backend,
        { workspaceId, userId: user.id, requestId },
        params.sessionId,
        body.noteIds,
      ),
    );
    mount(endpoints.createReport, ({ workspaceId, user, requestId, params }) =>
      createReport(prisma, { workspaceId, userId: user.id, requestId }, params.sessionId),
    );
    mount(endpoints.getReport, ({ workspaceId, params }) =>
      getReport(prisma, workspaceId, params.reportId),
    );
    mount(endpoints.listAuditEvents, ({ workspaceId, query }) =>
      listAuditEvents(prisma, workspaceId, query),
    );

    mount(endpoints.queryCandidates, ({ workspaceId, user, requestId, body }) =>
      queryCandidates(backend, { workspaceId, userId: user.id, requestId }, body),
    );

    mount(endpoints.listEvidenceProposals, ({ workspaceId, query }) =>
      review.listProposals(prisma, workspaceId, query),
    );
    mount(endpoints.getEvidenceProposal, ({ workspaceId, params }) =>
      review.getProposal(prisma, workspaceId, params.proposalId),
    );
    // The reviewer is always the verified user. Nothing in the request can change it.
    mount(endpoints.approveEvidenceProposal, ({ workspaceId, user, params, body, requestId }) =>
      review.approve(prisma, {
        workspaceId,
        proposalId: params.proposalId,
        reviewerId: user.id,
        explanation: body.explanation,
        requestId,
      }),
    );
    mount(endpoints.rejectEvidenceProposal, ({ workspaceId, user, params, body, requestId }) =>
      review.reject(prisma, {
        workspaceId,
        proposalId: params.proposalId,
        reviewerId: user.id,
        explanation: body.explanation,
        requestId,
      }),
    );
  }

  // Anything not mounted above answers 501, or 503 when sign-in is not set up. Both
  // tell a client "right URL, not available", unlike a 404.
  for (const contract of Object.values<EndpointContract>(endpoints)) {
    if (contract.access === "public") continue;
    // Access still applies, but there is no point in validating input.
    mount({ ...contract, params: null, query: null, body: null }, () => {
      throw new AppError(
        "NOT_IMPLEMENTED",
        `${contract.method} ${contract.path} is planned but not implemented`,
      );
    });
  }
  return router;
}
