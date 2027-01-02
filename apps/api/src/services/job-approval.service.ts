import type { ApproveRequirementsRequest, JobDetail } from "@hireflow/shared";
import { findPassage } from "../documents/locate.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import {
  findJobWithRequirements,
  lockJobForApproval,
  saveApproval,
  type JobWithRequirements,
  type RequirementCorrection,
} from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { toJobDetail } from "./job.service.js";
import { groundRequirements, labelKey, tidyLabel, unsafeWordingIn } from "./requirement-grounding.js";
import type { UnsafeWording } from "./requirement-wording.js";

const stale = () =>
  new AppError(
    "CONFLICT",
    "This job's requirements changed since this page showed them. Reload the job and review them again",
  );

/**
 * Refuses an approval unless the job waits for one and the request names exactly the
 * requirements it has, none of them changed since the recruiter saw it.
 */
function assertCurrent(
  { status, requirements }: JobWithRequirements,
  { requirements: kept, removed }: ApproveRequirementsRequest,
): void {
  if (status === "READY") {
    throw new AppError("CONFLICT", "This job's requirements are already approved");
  }
  if (status !== "DRAFT") {
    throw new AppError("CONFLICT", `The requirements of a job that is ${status} cannot be approved`);
  }
  const shown = new Map(
    [...kept, ...removed].map(({ id, updatedAt }) => [id.toLowerCase(), Date.parse(updatedAt)]),
  );
  const isCurrent =
    shown.size === requirements.length &&
    requirements.every(({ id, updatedAt }) => shown.get(id) === updatedAt.getTime());
  if (!isCurrent) throw stale();
}

const UNSAFE: Record<UnsafeWording, string> = {
  PERSONAL: "This is about who a person is, not their work, so it cannot be a requirement. Remove it",
  INSTRUCTION: "This reads like an instruction to an AI tool, not a requirement. Remove it",
};

/**
 * Checks the requirements to approve against the job description, and returns what to change.
 * A correction follows the same rules as an analysis. It is refused rather than adjusted,
 * because the recruiter approves the wording they see. Every requirement is checked for
 * wording that may never be saved, because one from before a rule existed can have it too.
 */
function checkRequirements(
  { description, requirements }: JobWithRequirements,
  request: ApproveRequirementsRequest,
): RequirementCorrection[] {
  const saved = new Map(requirements.map((row) => [row.id, row]));
  const details: { path: string; message: string }[] = [];
  const corrections: RequirementCorrection[] = [];
  const labels: { index: number; key: string; isNew: boolean }[] = [];

  for (const [index, item] of request.requirements.entries()) {
    const row = saved.get(item.id.toLowerCase());
    if (!row) throw stale();
    const refuse = (field: "label" | "importance" | "sourceExcerpt", message: string) =>
      details.push({ path: `body.requirements.${index}.${field}`, message });

    const label = item.label === undefined ? row.label : tidyLabel(item.label);
    const { category = row.category, importance = row.importance } = item;
    const sourceExcerpt = item.sourceExcerpt ?? row.sourceExcerpt;
    const isReworded = label !== row.label || sourceExcerpt !== row.sourceExcerpt;
    const isCorrected = isReworded || category !== row.category || importance !== row.importance;
    labels.push({ index, key: labelKey(label), isNew: label !== row.label });

    if (!findPassage(description, sourceExcerpt)) {
      refuse("sourceExcerpt", "This passage is not in the job description. Copy it from there");
      continue;
    }
    const unsafe = unsafeWordingIn(
      { label, description: isReworded ? sourceExcerpt : row.description, sourceExcerpt },
      description,
    );
    if (unsafe) {
      refuse(label !== row.label ? "label" : "sourceExcerpt", UNSAFE[unsafe]);
      continue;
    }
    if (!isCorrected) continue;
    if (!isReworded && importance === row.importance) {
      corrections.push({ id: row.id, data: { category } });
      continue;
    }

    const [grounded] = groundRequirements(
      [{ label, description: sourceExcerpt, category, importance, sourceExcerpt }],
      description,
      { isReviewed: true },
    ).requirements;
    if (!grounded) {
      refuse(
        label !== row.label ? "label" : isReworded ? "sourceExcerpt" : "importance",
        "The passage does not ask for this, or its wording cannot be used",
      );
      continue;
    }
    if (isReworded && grounded.label !== label) {
      refuse("label", `Use the passage's own words, put together as they are there, such as “${grounded.label}”`);
      continue;
    }
    if (grounded.importance !== importance) {
      refuse(
        "importance",
        grounded.importance === "REQUIRED"
          ? "The job description says that this is required"
          : "The job description says that this is optional",
      );
      continue;
    }
    corrections.push({
      id: row.id,
      data: {
        category,
        importance,
        ...(isReworded
          ? { label, description: grounded.description, sourceExcerpt: grounded.sourceExcerpt }
          : {}),
      },
    });
  }

  for (const { index, key, isNew } of labels) {
    if (isNew && labels.some((other) => other.index !== index && other.key === key)) {
      details.push({
        path: `body.requirements.${index}.label`,
        message: "Another requirement already says this. Remove one of them",
      });
    }
  }
  if (details.length > 0) {
    throw new AppError("VALIDATION_ERROR", "Some requirements cannot be approved like this", details);
  }
  return corrections;
}

const describe = (approved: number, corrected: number, removed: number, emptyItems: number) =>
  `Approved ${approved} ${approved === 1 ? "requirement" : "requirements"}` +
  (corrected > 0 ? `, ${corrected} of them corrected` : "") +
  (removed > 0 ? `. Removed ${removed}` : "") +
  (emptyItems > 0
    ? `, with ${emptyItems} empty evidence ${emptyItems === 1 ? "entry" : "entries"} of resumes uploaded earlier`
    : "");

/**
 * Makes a DRAFT job READY with the requirements that the signed-in recruiter reviewed. The
 * corrections, the removals, the status and the audit event are saved together or not at
 * all. Of several simultaneous approvals only one succeeds, and the others get CONFLICT.
 */
export async function approveRequirements(
  prisma: PrismaClient,
  context: AuditContext,
  jobId: string,
  request: ApproveRequirementsRequest,
): Promise<JobDetail> {
  const { workspaceId } = context;
  const missing = () => new AppError("NOT_FOUND", "Job not found");
  const before = await findJobWithRequirements(prisma, workspaceId, jobId);
  if (!before) throw missing();
  assertCurrent(before, request);
  // Before the transaction, because these checks can be slow and the locks stop uploads.
  const corrections = checkRequirements(before, request);
  const removed = request.removed.map(({ id }) => id.toLowerCase());

  return prisma.$transaction(async (tx) => {
    const job = await lockJobForApproval(tx, workspaceId, jobId);
    if (!job) throw missing();
    // Again, now that nothing can change any more. The checks above hold only for the same text.
    assertCurrent(job, request);
    if (job.description !== before.description) throw stale();

    const { emptyItemsRemoved } = await saveApproval(tx, job, removed, corrections);
    await recordAudit(tx, context, {
      action: "JOB_REQUIREMENTS_APPROVED",
      entityType: "JOB",
      entityId: jobId,
      summary: describe(request.requirements.length, corrections.length, removed.length, emptyItemsRemoved),
    });
    const saved = await findJobWithRequirements(tx, workspaceId, jobId);
    if (!saved) throw missing();
    return toJobDetail(saved);
  });
}
