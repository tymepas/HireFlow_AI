import { endpoints, type EndpointContract } from "@hireflow/shared";
import { Router, type RequestHandler } from "express";
import { healthController } from "../controllers/health.controller.js";
import { requireWorkspace } from "../middleware/workspace.js";
import type { Env } from "../schemas/env.js";
import { AppError } from "../utils/errors.js";

export function createApiRouter(env: Env): Router {
  const router = Router();

  router.get(endpoints.getHealth.path, healthController(env));

  // Mount feature routers here, each behind requireWorkspace, for example:
  //   router.use(requireWorkspace, createJobRouter(deps));

  mountProposedEndpoints(router);
  return router;
}

/**
 * Answers 501 for endpoints that have a contract but no implementation, so
 * clients can tell "not built yet" from "wrong URL". An endpoint leaves this
 * list when its contract status becomes "implemented".
 */
function mountProposedEndpoints(router: Router): void {
  const contracts: EndpointContract[] = Object.values(endpoints);
  for (const contract of contracts) {
    if (contract.status !== "proposed") continue;
    const notImplemented: RequestHandler = () => {
      throw new AppError(
        "NOT_IMPLEMENTED",
        `${contract.method} ${contract.path} is planned but not implemented`,
      );
    };
    const method = contract.method.toLowerCase() as "get" | "post" | "patch" | "delete";
    router[method](contract.path, requireWorkspace, notImplemented);
  }
}
