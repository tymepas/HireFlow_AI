import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

/**
 * Create one client per process and pass it to repositories. Every repository
 * method takes a workspaceId and includes it in its `where` clause.
 */
export const createPrismaClient = (databaseUrl: string, maxConnections = 10) =>
  new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, max: maxConnections }),
  });
