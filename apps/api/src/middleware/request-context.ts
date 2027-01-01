import { randomUUID } from "node:crypto";
import { REQUEST_ID_HEADER } from "@hireflow/shared";
import type { RequestHandler } from "express";
import type { Logger } from "pino";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      requestId: string;
      /** Set by requireWorkspace. */
      workspaceId?: string;
    }
  }
}

const SAFE_ID = /^[\w-]{8,128}$/;

/**
 * Assigns a request ID and logs one line per response. The log uses the route
 * pattern rather than the URL, so IDs and query text stay out of it.
 */
export const requestContext =
  (logger: Logger): RequestHandler =>
  (req, res, next) => {
    const incoming = req.get(REQUEST_ID_HEADER);
    const requestId = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
    res.locals.requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);

    const startedAt = performance.now();
    res.on("finish", () => {
      const route: unknown = req.route?.path;
      logger.info(
        {
          requestId,
          method: req.method,
          route: typeof route === "string" ? route : "unmatched",
          status: res.statusCode,
          durationMs: Math.round(performance.now() - startedAt),
        },
        "request completed",
      );
    });
    next();
  };
