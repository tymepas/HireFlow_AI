import type { AuditAction, AuditEntityType } from "@hireflow/shared";
import type { Prisma } from "../generated/prisma/client.js";
import type { AgentName } from "../ai/provider.js";

export interface AuditContext {
  workspaceId: string;
  requestId: string;
  /** The signed-in user who started the action. */
  userId: string;
}

export interface NewAuditEvent {
  action: AuditAction;
  entityType: AuditEntityType;
  /** Null when the action is not about one record. */
  entityId: string | null;
  summary: string;
  /** Set when an agent, not the user, produced the result. */
  agent?: AgentName;
}

/**
 * Adds audit events in the caller's transaction, in one query. A `summary` must
 * never contain a name, file name, quote or other personal data, because events
 * are kept when a candidate is deleted.
 */
export const recordAudit = (
  tx: Prisma.TransactionClient,
  context: AuditContext,
  ...events: NewAuditEvent[]
) =>
  tx.auditEvent.createMany({
    data: events.map(({ agent, ...event }) => ({
      ...event,
      workspaceId: context.workspaceId,
      requestId: context.requestId,
      actorType: agent ? "AGENT" : "RECRUITER",
      actorId: agent ? null : context.userId,
      actorName: agent ?? null,
    })),
  });
