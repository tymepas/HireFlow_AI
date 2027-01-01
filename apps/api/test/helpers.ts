import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import type { Router } from "express";

export const testEnv = (overrides: NodeJS.ProcessEnv = {}) =>
  loadEnv({ NODE_ENV: "test", ...overrides });

/** An app whose log lines are collected instead of printed. */
export function testApp(router?: Router) {
  const logs: string[] = [];
  const env = testEnv();
  const logger = createLogger(env, { write: (line) => void logs.push(line) });
  return { app: createApp({ env, logger, ...(router ? { router } : {}) }), logs };
}
