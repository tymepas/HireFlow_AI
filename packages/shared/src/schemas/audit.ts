import { z } from "zod";
import { boundedText, IdSchema, TimestampSchema } from "./common.js";

export const AuditActorTypeSchema = z.enum(["RECRUITER", "AGENT", "SYSTEM"]);
export type AuditActorType = z.infer<typeof AuditActorTypeSchema>;

export const AuditActionSchema = z.enum([
  "JOB_CREATED",
  "JOB_ANALYZED",
  "JOB_ANALYSIS_FAILED",
  "JOB_REQUIREMENTS_APPROVED",
  "DOCUMENT_UPLOADED",
  "CANDIDATE_CREATED",
  "CANDIDATE_UPDATED",
  "CANDIDATE_DELETED",
  "LEDGER_CREATED",
  "EVIDENCE_PROPOSED",
  "EVIDENCE_PROPOSAL_APPROVED",
  "EVIDENCE_PROPOSAL_REJECTED",
  "INTERVIEW_CREATED",
  "QUESTIONS_GENERATED",
  "NOTE_ADDED",
  "REPORT_GENERATED",
  "CANDIDATES_QUERIED",
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const AuditEntityTypeSchema = z.enum([
  "JOB",
  "CANDIDATE",
  "SOURCE_DOCUMENT",
  "EVIDENCE_LEDGER",
  "EVIDENCE_ITEM",
  "EVIDENCE_PROPOSAL",
  "INTERVIEW_SESSION",
  "INTERVIEW_NOTE",
  "EVALUATION_REPORT",
]);
export type AuditEntityType = z.infer<typeof AuditEntityTypeSchema>;

/** Append-only. `summary` must not contain candidate personal data. */
export const AuditEventSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  actorType: AuditActorTypeSchema,
  /** The signed-in user. Null for agents and the system. */
  actorId: IdSchema.nullable(),
  /** Agent or service name. Null for people. */
  actorName: boundedText(120).nullable(),
  action: AuditActionSchema,
  entityType: AuditEntityTypeSchema,
  /** Null for actions that do not target one entity, such as a pool query. */
  entityId: IdSchema.nullable(),
  summary: boundedText(500),
  requestId: z.string().max(128).nullable(),
  createdAt: TimestampSchema,
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;
