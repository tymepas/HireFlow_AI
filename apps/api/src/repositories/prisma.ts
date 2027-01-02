import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const VERIFICATION_MODES = new Set(["verify-full", "verify-ca"]);

/**
 * Connection settings with TLS always on for remote databases.
 *
 * In production, `caCertificate` is required so the server's identity is always
 * verified. When the URL requests `sslmode=verify-full` (or `verify-ca`) and no
 * certificate is provided, this function throws rather than silently falling
 * back to an unverified connection.
 */
export function connectionConfig(
  databaseUrl: string,
  caCertificate?: string,
  nodeEnv?: string,
) {
  const url = new URL(databaseUrl);
  const requestedMode = url.searchParams.get("sslmode");

  // Strip parameters that would override the programmatic ssl setting below.
  for (const key of ["sslmode", "sslrootcert", "uselibpqcompat"]) url.searchParams.delete(key);

  if (LOCAL_HOSTS.has(url.hostname)) {
    return { connectionString: url.toString(), ssl: false as const };
  }

  if (requestedMode && VERIFICATION_MODES.has(requestedMode) && !caCertificate) {
    throw new Error(
      `DATABASE_URL requests ${requestedMode}, but DATABASE_CA_CERT is not set. ` +
        "Provide the certificate or remove the sslmode parameter.",
    );
  }

  if (nodeEnv === "production" && !caCertificate) {
    throw new Error(
      "DATABASE_CA_CERT is required in production. " +
        "Set it to the Supabase root certificate so the server's identity is verified.",
    );
  }

  const ssl = caCertificate
    ? { ca: caCertificate, rejectUnauthorized: true }
    : { rejectUnauthorized: false };

  return { connectionString: url.toString(), ssl };
}

/**
 * Create one client per process and pass it to repositories. Every repository
 * method takes a workspaceId and includes it in its `where` clause.
 */
export const createPrismaClient = (
  databaseUrl: string,
  {
    caCertificate,
    maxConnections = 10,
    nodeEnv,
  }: { caCertificate?: string; maxConnections?: number; nodeEnv?: string } = {},
) =>
  new PrismaClient({
    adapter: new PrismaPg({
      ...connectionConfig(databaseUrl, caCertificate, nodeEnv),
      max: maxConnections,
      connectionTimeoutMillis: 10_000,
    }),
    // The defaults (2 and 5 seconds) are tight for a distant database.
    transactionOptions: { maxWait: 10_000, timeout: 20_000 },
  });
