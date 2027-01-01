import type { HealthResponse } from "@hireflow/shared";
import type { Env } from "../schemas/env.js";

export const getHealth = (env: Env, now = new Date()): HealthResponse => ({
  status: "ok",
  service: "hireflow-api",
  aiMode: env.AI_MODE,
  databaseConfigured: env.DATABASE_URL !== undefined,
  timestamp: now.toISOString(),
});
