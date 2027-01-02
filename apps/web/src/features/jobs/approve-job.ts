import type { ApproveRequirementsBody, JobDetail, JobRequirement } from "@hireflow/shared";
import { ApiRequestError } from "@/lib/api-client";
import { awaitsApproval, hasNewRequirements, statusOf, type Notice } from "./analyze-job";

/** An approval only saves, so it takes no longer than creating a job. */
export const APPROVAL_TIMEOUT_MS = 30_000;

// --- The recruiter's review, before it is sent ------------------------------------

/** What a recruiter can correct. The API derives the description from the passage. */
export type Wording = Pick<JobRequirement, "label" | "category" | "importance" | "sourceExcerpt">;
/** What the recruiter did with one requirement. One that is not in the review is kept as it is. */
export type Decision = { removed: true } | { removed: false; wording: Wording };
export type Review = Readonly<Record<string, Decision>>;

const FIELDS = ["label", "category", "importance", "sourceExcerpt"] as const;

/** Only the fields that differ, so that an unchanged requirement is approved as it is. */
function changesIn(requirement: JobRequirement, wording: Wording): Partial<Wording> {
  return Object.fromEntries(
    FIELDS.filter((field) => wording[field].trim() !== requirement[field]).map((field) => [
      field,
      wording[field].trim(),
    ]),
  );
}

export const isRemoved = (review: Review, id: string) => review[id]?.removed === true;
export const isCorrected = (review: Review, requirement: JobRequirement) => {
  const decision = review[requirement.id];
  return decision?.removed === false && Object.keys(changesIn(requirement, decision.wording)).length > 0;
};
export const wordingOf = (review: Review, requirement: JobRequirement): Wording => {
  const decision = review[requirement.id];
  return decision?.removed === false ? decision.wording : requirement;
};

/** Names every requirement the page shows, so that the API can refuse an outdated page. */
export function approvalRequest(
  requirements: readonly JobRequirement[],
  review: Review,
): ApproveRequirementsBody {
  const shown = ({ id, updatedAt }: JobRequirement) => ({ id, updatedAt });
  return {
    requirements: requirements
      .filter(({ id }) => !isRemoved(review, id))
      .map((item) => ({ ...shown(item), ...changesIn(item, wordingOf(review, item)) })),
    removed: requirements.filter(({ id }) => isRemoved(review, id)).map(shown),
  };
}

/** What is empty in the requirements to approve, by their IDs. The API checks everything else. */
export function missingText(requirements: readonly JobRequirement[], review: Review) {
  const missing: Record<string, string> = {};
  for (const requirement of requirements) {
    const { label, sourceExcerpt } = wordingOf(review, requirement);
    if (label.trim() === "") missing[requirement.id] = "Enter the requirement, or remove it.";
    else if (sourceExcerpt.trim() === "") {
      missing[requirement.id] = "Enter the passage that asks for this, or remove the requirement.";
    }
  }
  return missing;
}

/** Changes whenever the job has other requirements, so that a review never moves to new ones. */
export const reviewKey = (requirements: readonly JobRequirement[]) =>
  requirements.map(({ id, updatedAt }) => `${id}@${updatedAt}`).join();

// --- The answer -------------------------------------------------------------------

/** Why an approval was not saved. */
export interface ApprovalOutcome {
  kind: "stale" | "failed" | "unconfirmed";
  /** What is wrong with single requirements, by their IDs. */
  problems: Readonly<Record<string, string>>;
}

export type ApprovalFailure =
  /** Nothing was saved, and the job need not be read to say why. */
  | { kind: "refused"; message: string; problems: ApprovalOutcome["problems"] }
  /** The requirements changed, or something depends on them, or they are already approved. */
  | { kind: "conflict" }
  | { kind: "missing" }
  /** It may have been saved: no clear answer came back. */
  | { kind: "unconfirmed" };

const refused = (message: string, problems: ApprovalOutcome["problems"] = {}): ApprovalFailure => ({
  kind: "refused",
  message: `Not approved. ${message}`,
  problems,
});

/** The API names a requirement by its place in the request: "body.requirements.2.label". */
function problemsIn({ details = [] }: ApiRequestError, { requirements }: ApproveRequirementsBody) {
  const problems: Record<string, string> = {};
  for (const { path, message } of details) {
    const index = /^body\.requirements\.(\d+)(?:\.|$)/.exec(path)?.[1];
    const id = index === undefined ? undefined : requirements[Number(index)]?.id;
    if (id) problems[id] = problems[id] ? `${problems[id]} ${message}` : message;
  }
  return problems;
}

/** Explains a failed approval, without guessing what the server did. */
export function explainApprovalFailure(
  error: unknown,
  request: ApproveRequirementsBody,
): ApprovalFailure {
  // This includes a timeout.
  if (!(error instanceof ApiRequestError)) return { kind: "unconfirmed" };
  switch (error.code) {
    case "NOT_FOUND":
      return { kind: "missing" };
    case "CONFLICT":
      return { kind: "conflict" };
    case "VALIDATION_ERROR": {
      const problems = problemsIn(error, request);
      const count = Object.keys(problems).length;
      return count === 0
        ? refused("The server did not accept this request.")
        : refused(
            `${count === 1 ? "One requirement" : `${count} requirements`} cannot be approved like this. See the note on ${count === 1 ? "it" : "each"} below.`,
            problems,
          );
    }
    case "UNAUTHENTICATED":
      return refused("Your sign-in was not accepted. Sign out, then sign in again to continue.");
    case "FORBIDDEN":
    case "WORKSPACE_REQUIRED":
      return refused("You do not have access to this workspace. Ask your administrator to check your access.");
    case "NOT_IMPLEMENTED":
    case "NOT_CONFIGURED":
      return refused("This server cannot approve requirements yet. Tell your administrator.");
    case "AUTH_UNAVAILABLE":
      return refused("Your sign-in could not be checked just now. Try again in a moment.");
  }
  const { status } = error;
  if (status !== undefined && status >= 400 && status < 500) {
    return refused("The server did not accept this request. Try again.");
  }
  return { kind: "unconfirmed" };
}

export const APPROVED: Notice = {
  tone: "info",
  text: "Requirements approved. This job is ready for evidence and interviews.",
  takesFocus: true,
};
export const GONE_BEFORE_APPROVAL: Notice = {
  tone: "error",
  text: "This job no longer exists, so nothing was approved.",
};

/**
 * What to say after a failure. `after` is the job as read after the failure, or undefined if
 * it was not read or could not be. `mustCheck` asks for a reload before another attempt.
 */
export function afterApprovalFailure(
  failure: Exclude<ApprovalFailure, { kind: "missing" }>,
  before: JobDetail,
  after: JobDetail | undefined,
): { notice: Notice; approval: ApprovalOutcome | null; mustCheck: boolean } {
  const say = (
    text: string,
    kind: ApprovalOutcome["kind"] | null,
    { problems = {}, mustCheck = false }: { problems?: ApprovalOutcome["problems"]; mustCheck?: boolean } = {},
  ) => ({
    notice: { tone: "error" as const, text, takesFocus: true },
    approval: kind && { kind, problems },
    mustCheck,
  });

  if (failure.kind === "refused") {
    return say(failure.message, "failed", { problems: failure.problems });
  }
  if (!after) {
    return say(
      "We could not confirm whether the approval was saved, and the job could not be reloaded. Check the job before you try again.",
      "unconfirmed",
      { mustCheck: true },
    );
  }
  if (after.job.status === "READY") {
    // After a lost answer this may be the approval from this page, or someone else's.
    return say(
      failure.kind === "conflict"
        ? "Not approved again. This job's requirements were already approved, and your changes were not saved. The approved list is below."
        : "We did not get an answer, but this job's requirements are approved now. Check that the list below is the one you want.",
      null,
    );
  }
  if (!awaitsApproval(after)) {
    return say(
      statusOf(after.job) === "ANALYZING"
        ? "Not approved. The description is being analyzed again, so this list may be replaced. Check the job when that is done."
        : "Not approved. This job is no longer waiting for approval.",
      null,
    );
  }
  if (hasNewRequirements(before, after) || reviewKey(before.requirements) !== reviewKey(after.requirements)) {
    return say(
      "Not approved. The requirements changed since this page showed them, so your changes were not kept. The current list is below. Review it before you approve.",
      "stale",
    );
  }
  return say(
    failure.kind === "conflict"
      ? "Not approved. Evidence or interview questions already depend on a requirement you removed or corrected. Undo that change, then approve again."
      : "Not approved. Something went wrong and nothing was saved. Your changes are still here, so you can try again.",
    "failed",
  );
}
