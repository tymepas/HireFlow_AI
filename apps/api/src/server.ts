import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createLogger } from "./config/logger.js";

const env = loadEnv();
const logger = createLogger(env);

const server = createApp({ env, logger }).listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ port: env.PORT, errorName: error.name }, "could not start the API");
    process.exit(1);
  }
  logger.info({ port: env.PORT, aiMode: env.AI_MODE }, "API listening");
});

function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, "shutting down");
  server.close(() => process.exit(0));
  // Do not wait forever for idle keep-alive connections.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
