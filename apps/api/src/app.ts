import { API_PREFIX, REQUEST_ID_HEADER, WORKSPACE_HEADER } from "@hireflow/shared";
import cors from "cors";
import express, { type Express, type Router } from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { errorHandler, notFound } from "./middleware/error-handler.js";
import { requestContext } from "./middleware/request-context.js";
import { createApiRouter, type Backend } from "./routes/index.js";
import type { Env } from "./schemas/env.js";

/** Large enough for a 50,000-character job description, small enough to limit abuse. */
export const JSON_BODY_LIMIT = "256kb";

export interface AppDependencies {
  env: Env;
  logger: Logger;
  /** Undefined when Supabase or the database is not configured. */
  backend?: Backend;
  /** Tests can supply their own routes. */
  router?: Router;
}

export function createApp({
  env,
  logger,
  backend,
  router = createApiRouter(env, logger, backend),
}: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(requestContext(logger));
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      methods: ["GET", "POST", "PATCH", "DELETE"],
      allowedHeaders: ["authorization", "content-type", WORKSPACE_HEADER, REQUEST_ID_HEADER],
      exposedHeaders: [REQUEST_ID_HEADER],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  app.use(API_PREFIX, router);
  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
