import type { PrismaClient } from "../generated/prisma/client.js";

export const isWorkspaceMember = async (
  prisma: PrismaClient,
  workspaceId: string,
  userId: string,
): Promise<boolean> =>
  (await prisma.workspaceMember.count({ where: { workspaceId, userId } })) > 0;

export const findWorkspacesForUser = (prisma: PrismaClient, userId: string) =>
  prisma.workspace.findMany({
    where: { members: { some: { userId } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
