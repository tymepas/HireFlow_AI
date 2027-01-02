import { PrismaPg } from "@prisma/adapter-pg";
import { connectionConfig, type ConnectionOptions } from "../config/database-connection.js";
import { PrismaClient } from "../generated/prisma/client.js";

/**
 * Create one client per process and pass it to repositories. Every repository
 * method takes a workspaceId and includes it in its `where` clause.
 */
export const createPrismaClient = (
  databaseUrl: string,
  { maxConnections = 10, ...options }: ConnectionOptions & { maxConnections?: number },
) =>
  new PrismaClient({
    adapter: new PrismaPg({
      ...connectionConfig(databaseUrl, options),
      max: maxConnections,
      connectionTimeoutMillis: 10_000,
    }),
    // The defaults (2 and 5 seconds) are tight for a distant database.
    transactionOptions: { maxWait: 10_000, timeout: 20_000 },
  });
