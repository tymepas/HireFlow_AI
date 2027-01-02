/* eslint-disable no-console -- shared by command-line tools */
import { loadEnv } from "../src/config/env.js";
import { createPrismaClient } from "../src/repositories/prisma.js";
import { projectRefFromDatabaseUrl } from "../src/utils/supabase-project.js";

/**
 * Connects to the configured database, but only when `expected` names its project.
 * Scripts that write use this, so none of them can hit the wrong one.
 */
export function connectToNamedProject(expected: string | undefined) {
  const env = loadEnv();
  const { DATABASE_URL, DATABASE_CA_CERT, NODE_ENV } = env;
  if (!DATABASE_URL) {
    console.error("Set DATABASE_URL in .env first.");
    process.exit(1);
  }
  const target = projectRefFromDatabaseUrl(DATABASE_URL) ?? new URL(DATABASE_URL).hostname;
  if (NODE_ENV === "production" || expected !== target) {
    console.error(`Name the development project to write to. Configured: ${target}.`);
    process.exit(1);
  }
  return createPrismaClient(DATABASE_URL, {
    maxConnections: 1,
    ...(DATABASE_CA_CERT ? { caCertificate: DATABASE_CA_CERT } : {}),
  });
}
