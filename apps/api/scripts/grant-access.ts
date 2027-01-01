/* eslint-disable no-console -- a command-line tool */
import { IdSchema, WorkspaceSchema } from "@hireflow/shared";
import { loadEnv } from "../src/config/env.js";
import { createPrismaClient } from "../src/repositories/prisma.js";
import { projectRefFromDatabaseUrl } from "../src/utils/supabase-project.js";

/**
 * Gives a Supabase user access to a workspace, creating it if needed:
 *
 *   npm run access:grant <user-id> <workspace-slug> "<Workspace name>"
 *
 * There is no endpoint for this on purpose: only someone with the database
 * credentials can add people.
 */
const [userIdArgument, slugArgument, nameArgument] = process.argv.slice(2);
const userId = IdSchema.safeParse(userIdArgument);
const workspace = WorkspaceSchema.pick({ slug: true, name: true }).safeParse({
  slug: slugArgument,
  name: nameArgument ?? slugArgument,
});
if (!userId.success || !workspace.success) {
  console.error('Usage: npm run access:grant <user-id> <workspace-slug> "<Workspace name>"');
  console.error("Copy the user ID from Authentication > Users. Slugs look like northwind-demo.");
  process.exit(1);
}

const { DATABASE_URL, DATABASE_CA_CERT } = loadEnv();
if (!DATABASE_URL) {
  console.error("Set DATABASE_URL in .env first.");
  process.exit(1);
}

const prisma = createPrismaClient(DATABASE_URL, {
  maxConnections: 1,
  ...(DATABASE_CA_CERT ? { caCertificate: DATABASE_CA_CERT } : {}),
});
try {
  const { slug, name } = workspace.data;
  const { id: workspaceId } = await prisma.workspace.upsert({
    where: { slug },
    create: { slug, name },
    update: {},
  });
  const member = { workspaceId, userId: userId.data };
  await prisma.workspaceMember.upsert({
    where: { workspaceId_userId: member },
    create: member,
    update: {},
  });
  const target = projectRefFromDatabaseUrl(DATABASE_URL) ?? "a local database";
  console.log(`User ${userId.data} can now use workspace "${slug}" (${workspaceId}) in ${target}.`);
} finally {
  await prisma.$disconnect();
}
