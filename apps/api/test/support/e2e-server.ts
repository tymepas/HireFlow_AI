/* eslint-disable no-console -- a command-line tool */
import { createApp } from "../../src/app.js";
import { loadEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { testBackend } from "../helpers.js";
import { addPendingAuditAction, seedFixtures, startTestDatabase } from "./database.js";
import { startFakeSupabase } from "./fake-supabase.js";
import { testUsers } from "./users.js";

/** The real API on a throwaway database, with the local Supabase stand-in. */
const [supabase, database] = await Promise.all([
  startFakeSupabase(Object.values(testUsers), 54399),
  startTestDatabase(),
]);
await addPendingAuditAction(database.db);
await seedFixtures(database.prisma);

const env = loadEnv({ NODE_ENV: "test", CORS_ORIGINS: "http://localhost:3100" });
const app = createApp({
  env,
  logger: createLogger(env),
  backend: testBackend(database.prisma, supabase.url),
});
app.listen(4100, () => console.log("End-to-end API ready"));
