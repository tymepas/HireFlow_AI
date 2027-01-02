import type {
  Job,
  JobRequirement,
  JobStatus,
  RequirementCategory,
  RequirementImportance,
} from "@hireflow/shared";
import { ApiRequestError } from "@/lib/api-client";

export const CATEGORY_LABEL: Record<RequirementCategory, string> = {
  SKILL: "Skill",
  EXPERIENCE: "Experience",
  EDUCATION: "Education",
  CERTIFICATION: "Certification",
  RESPONSIBILITY: "Responsibility",
  OTHER: "Other",
};

export const IMPORTANCE_LABEL: Record<RequirementImportance, string> = {
  REQUIRED: "Must have",
  PREFERRED: "Nice to have",
};

/** Why a job has no requirements to show. */
export const NO_REQUIREMENTS: Record<JobStatus, string> = {
  DRAFT: "No requirements have been found in this description yet.",
  ANALYZING: "This description is being analyzed.",
  READY: "This job was marked ready without any requirements.",
  FAILED: "The analysis failed, so no requirements were saved.",
  ARCHIVED: "This job was archived without any requirements.",
};

/** The department and location, or an empty string when the job has neither. */
export const jobPlace = ({ department, location }: Pick<Job, "department" | "location">) =>
  [department, location].filter(Boolean).join(", ");

/** The contract does not promise an order, so sort by each requirement's own position. */
export const inOrder = (requirements: readonly JobRequirement[]) =>
  [...requirements].sort((a, b) => a.position - b.position);

/** True when no job can be at this address: it does not exist, or its ID is malformed. */
export function isMissingJob(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) return false;
  if (error.code === "NOT_FOUND") return true;
  return (
    error.code === "VALIDATION_ERROR" &&
    (error.details ?? []).some(({ path }) => path === "params.jobId")
  );
}
