import { IdSchema, WORKSPACE_HEADER } from "@hireflow/shared";
import type { RequestHandler } from "express";
import { AppError } from "../utils/errors.js";

/**
 * Reads the workspace every query must be scoped to.
 *
 * This is not authentication: any caller can send any workspace ID. Before real
 * data is used, replace the header with a workspace taken from a verified session.
 */
export const requireWorkspace: RequestHandler = (req, res, next) => {
  const workspaceId = IdSchema.safeParse(req.get(WORKSPACE_HEADER));
  if (!workspaceId.success) {
    throw new AppError("WORKSPACE_REQUIRED", `Send a workspace UUID in the ${WORKSPACE_HEADER} header`);
  }
  res.locals.workspaceId = workspaceId.data;
  next();
};
