import type { AuthUser, CurrentUser } from "@hireflow/shared";
import type { PrismaClient } from "../generated/prisma/client.js";
import { findWorkspacesForUser } from "../repositories/workspace.repository.js";

export async function getCurrentUser(prisma: PrismaClient, user: AuthUser): Promise<CurrentUser> {
  const workspaces = await findWorkspacesForUser(prisma, user.id);
  return {
    user,
    workspaces: workspaces.map((workspace) => ({
      ...workspace,
      createdAt: workspace.createdAt.toISOString(),
      updatedAt: workspace.updatedAt.toISOString(),
    })),
  };
}
