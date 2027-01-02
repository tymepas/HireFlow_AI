import { createApp, type AppDependencies } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { MockProvider } from "../src/ai/mock.provider.js";
import type { AiProvider } from "../src/ai/provider.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { Orchestrator } from "../src/orchestration/orchestrator.js";
import type { Backend } from "../src/routes/index.js";
import { createDocumentStorage } from "../src/services/document-storage.service.js";
import { createTokenVerifier } from "../src/services/token-verifier.js";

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

/** A backend on the test database and the local Supabase stand-in, with mock AI. */
export const testBackend = (
  prisma: PrismaClient,
  supabaseUrl: string,
  provider: AiProvider = new MockProvider(),
): Backend => ({
  prisma,
  verifyToken: createTokenVerifier(supabaseUrl),
  storage: createDocumentStorage(supabaseUrl, "sb_secret_test"),
  orchestrator: new Orchestrator(provider, createLogger({ NODE_ENV: "test" })),
});
