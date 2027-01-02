import { endpoints, type EndpointContract } from "@hireflow/shared";
import { Router } from "express";
import type { Env } from "../schemas/env.js";
import { getCurrentUser } from "../services/current-user.service.js";
import * as review from "../services/evidence-review.service.js";
import { getHealth } from "../services/health.service.js";
import { AppError } from "../utils/errors.js";
import { mountEndpoint, type Backend, type EndpointHandler } from "./endpoint.js";

export type { Backend } from "./endpoint.js";

export function createApiRouter(env: Env, backend?: Backend): Router {
  const router = Router();
  const mount = <const C extends EndpointContract>(contract: C, handler: EndpointHandler<C>) =>
    mountEndpoint(router, backend, contract, handler);

  mount(endpoints.getHealth, () => getHealth(env));

  if (backend) {
    const { prisma } = backend;
    mount(endpoints.getCurrentUser, ({ user }) => getCurrentUser(prisma, user));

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
