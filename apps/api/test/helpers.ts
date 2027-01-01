import { createApp, type AppDependencies } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";

export const testEnv = (overrides: NodeJS.ProcessEnv = {}) =>
  loadEnv({ NODE_ENV: "test", ...overrides });

/** An app whose log lines are collected instead of printed. */
export function testApp({
  env: overrides,
  ...options
}: Pick<AppDependencies, "backend" | "router"> & { env?: NodeJS.ProcessEnv } = {}) {
  const logs: string[] = [];
  const env = testEnv(overrides);
  const logger = createLogger(env, { write: (line) => void logs.push(line) });
  return { app: createApp({ env, logger, ...options }), logs };
}
