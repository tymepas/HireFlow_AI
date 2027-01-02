import type { AuditAction, AuditEntityType } from "@hireflow/shared";
import type { Prisma } from "../generated/prisma/client.js";
import type { AgentName } from "../ai/provider.js";

export interface AuditContext {
  workspaceId: string;
  requestId: string;
  /** The signed-in user who started the action. */
  userId: string;
}

/**
 * Adds an audit event in the caller's transaction. `summary` must never contain a
 * name, file name, quote or other personal data, because events are kept when a
 * candidate is deleted.
 */
export const recordAudit = (
  tx: Prisma.TransactionClient,
  context: AuditContext,
  event: {
    action: AuditAction;
    entityType: AuditEntityType;
    entityId: string;
    summary: string;
    /** Set when an agent, not the user, produced the result. */
    agent?: AgentName;
  },
) => {
  const { agent, ...rest } = event;
  return tx.auditEvent.create({
    data: {
      ...rest,
      workspaceId: context.workspaceId,
      requestId: context.requestId,
      actorType: agent ? "AGENT" : "RECRUITER",
      actorId: agent ? null : context.userId,
      actorName: agent ?? null,
    },
  });
};
