import {
  EvaluationReportSchema,
  EVIDENCE_STATE_INFO,
  EvidenceStateSchema,
  type EvaluationReport,
} from "@hireflow/shared";
import type {
  EvaluationReport as ReportRow,
  EvidenceItem,
  Prisma,
  PrismaClient,
} from "../generated/prisma/client.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import { findLedger, findLedgerProposals } from "../repositories/evidence.repository.js";
import { findJobWithRequirements } from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { loadReferences, toItem } from "./evidence-mapper.js";
import { requireInterview } from "./interview.service.js";

const toReport = (row: ReportRow, ledgerId: string): EvaluationReport =>
  EvaluationReportSchema.parse({ ...row, ledgerId, createdAt: row.createdAt.toISOString() });

const clip = (text: string) => (text.length > 1_000 ? `${text.slice(0, 997)}...` : text);

/** What is still unknown about one requirement, or null when nothing is. */
function openQuestion(label: string, item: EvidenceItem): string | null {
  if (item.hasConflict) return clip(`${label}: sources disagree. ${item.conflictExplanation ?? ""}`.trim());
  if (item.state === "missing") return clip(`${label}: no evidence has been approved yet.`);
  if (item.state === "unclear") return clip(`${label}: the evidence is unclear. ${item.summary}`);
  if (item.state === "partial") return clip(`${label}: only partly covered. ${item.summary}`);
  return null;
}

/**
 * Saves the approved evidence as it is now. Code writes every sentence, so a report
 * cannot claim anything that nobody approved. It has no score and no recommendation.
 */
export async function createReport(
  prisma: PrismaClient,
  context: AuditContext,
  sessionId: string,
): Promise<EvaluationReport> {
  const { workspaceId } = context;
  const { jobId, candidateId } = (await requireInterview(prisma, workspaceId, sessionId)).ledger;
  const job = await findJobWithRequirements(prisma, workspaceId, jobId);
  // One snapshot, so an approval in between cannot mix two ledger versions.
  const { ledger, references, waiting } = await prisma.$transaction(
    async (tx) => {
      const found = await findLedger(tx, workspaceId, jobId, candidateId);
      if (!found) throw new AppError("NOT_FOUND", "Interview not found");
      const open = await findLedgerProposals(tx, workspaceId, found.id, ["proposed"]);
      return {
        ledger: found,
        references: await loadReferences(tx, workspaceId, found.items),
        waiting: open.length,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
  if (!job) throw new AppError("NOT_FOUND", "Interview not found");

  const labels = new Map(job.requirements.map(({ id, label }) => [id, label]));
  const openQuestions = ledger.items.flatMap(
    (item) => openQuestion(labels.get(item.requirementId) ?? "Requirement", item) ?? [],
  );
  const counts = EvidenceStateSchema.options.map(
    (state) =>
      `${ledger.items.filter((item) => item.state === state).length} ${EVIDENCE_STATE_INFO[state].label.toLowerCase()}`,
  );
  const conflicts = ledger.items.filter((item) => item.hasConflict).length;
  const summary = [
    `Approved evidence for ${ledger.items.length} requirements: ${counts.join(", ")}.`,
    conflicts > 0 &&
      `Sources disagree on ${conflicts} ${conflicts === 1 ? "requirement" : "requirements"}.`,
    waiting > 0 &&
      `${waiting} ${waiting === 1 ? "suggestion is" : "suggestions are"} still waiting for review and not included.`,
    "Missing means that no evidence was found yet, not that the candidate lacks the ability.",
  ]
    .filter(Boolean)
    .join(" ");
  const requirements = ledger.items.map((row) => {
    const { requirementId, state, summary: text, hasConflict, conflictExplanation, sources } =
      toItem(row, references);
    return { requirementId, state, summary: text, hasConflict, conflictExplanation, sources };
  });

  const report = await prisma.$transaction(async (tx) => {
    const created = await tx.evaluationReport.create({
      data: {
        workspaceId,
        sessionId,
        ledgerVersion: ledger.version,
        summary,
        requirements: requirements satisfies Prisma.InputJsonValue,
        openQuestions,
      },
    });
    await tx.interviewSession.update({ where: { id: sessionId }, data: { status: "COMPLETED" } });
    await recordAudit(tx, context, {
      action: "REPORT_GENERATED",
      entityType: "EVALUATION_REPORT",
      entityId: created.id,
      summary: `Report saved from ledger version ${ledger.version}`,
    });
    return created;
  });
  return toReport(report, ledger.id);
}

export async function getReport(
  prisma: PrismaClient,
  workspaceId: string,
  reportId: string,
): Promise<EvaluationReport> {
  const row = await prisma.evaluationReport.findFirst({
    where: { id: reportId, workspaceId },
    include: { session: { select: { ledgerId: true } } },
  });
  if (!row) throw new AppError("NOT_FOUND", "Report not found");
  const { session, ...report } = row;
  return toReport(report, session.ledgerId);
}
