import { createAiProvider } from "./ai/index.js";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createLogger } from "./config/logger.js";
import { Orchestrator } from "./orchestration/orchestrator.js";
import { createPrismaClient } from "./repositories/prisma.js";
import type { Backend } from "./routes/index.js";
import { createDocumentStorage } from "./services/document-storage.service.js";
import { createTokenVerifier } from "./services/token-verifier.js";

const env = loadEnv();
const logger = createLogger(env);

const backend: Backend | undefined =
  env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.DATABASE_URL
    ? {
        prisma: createPrismaClient(
          env.DATABASE_URL,
          env.DATABASE_CA_CERT ? { caCertificate: env.DATABASE_CA_CERT } : {},
        ),
        verifyToken: createTokenVerifier(env.SUPABASE_URL),
        storage: createDocumentStorage(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
        orchestrator: new Orchestrator(createAiProvider(env), logger),
      }
    : undefined;
if (!backend) {
  logger.warn("The Supabase settings are incomplete: only the health endpoint will work");
}

const server = createApp({ env, logger, ...(backend ? { backend } : {}) }).listen(
  env.PORT,
  (error) => {
    if (error) {
      logger.fatal({ port: env.PORT, errorName: error.name }, "could not start the API");
      process.exit(1);
    }
    logger.info({ port: env.PORT, aiMode: env.AI_MODE }, "API listening");
  },
);

function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, "shutting down");
  server.close(() => {
    void (backend?.prisma.$disconnect() ?? Promise.resolve()).finally(() => process.exit(0));
  });
  // Do not wait forever for idle keep-alive connections.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
