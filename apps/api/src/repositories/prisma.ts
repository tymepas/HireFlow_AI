import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Connection settings with TLS always on for remote databases. Supabase signs its
 * certificate with its own authority, so the connection is encrypted but the
 * server is verified only when DATABASE_CA_CERT holds that authority.
 */
export function connectionConfig(databaseUrl: string, caCertificate?: string) {
  const url = new URL(databaseUrl);
  // These would override the ssl setting below.
  for (const key of ["sslmode", "sslrootcert", "uselibpqcompat"]) url.searchParams.delete(key);
  const ssl = LOCAL_HOSTS.has(url.hostname)
    ? false
    : caCertificate
      ? { ca: caCertificate }
      : { rejectUnauthorized: false };
  return { connectionString: url.toString(), ssl };
}

/**
 * Create one client per process and pass it to repositories. Every repository
 * method takes a workspaceId and includes it in its `where` clause.
 */
export const createPrismaClient = (
  databaseUrl: string,
  { caCertificate, maxConnections = 10 }: { caCertificate?: string; maxConnections?: number } = {},
) =>
  new PrismaClient({
    adapter: new PrismaPg({
      ...connectionConfig(databaseUrl, caCertificate),
      max: maxConnections,
      connectionTimeoutMillis: 10_000,
    }),
    // The defaults (2 and 5 seconds) are tight for a distant database.
    transactionOptions: { maxWait: 10_000, timeout: 20_000 },
  });
