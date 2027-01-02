import { AuditEventSchema, type AuditEntityType } from "@hireflow/shared";
import type { PrismaClient } from "../generated/prisma/client.js";
import { toPage } from "./mapping.js";

/** Newest first. Events are kept when the record they describe is deleted. */
export async function listAuditEvents(
  prisma: PrismaClient,
  workspaceId: string,
  query: {
    limit: number;
    cursor?: string | undefined;
    entityType?: AuditEntityType | undefined;
    entityId?: string | undefined;
  },
) {
  const { limit, cursor, entityType, entityId } = query;
  const rows = await prisma.auditEvent.findMany({
    where: {
      workspaceId,
      ...(entityType ? { entityType } : {}),
      ...(entityId ? { entityId } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor, workspaceId }, skip: 1 } : {}),
  });
  return toPage(rows, limit, (row) =>
    AuditEventSchema.parse({ ...row, createdAt: row.createdAt.toISOString() }),
  );
}
