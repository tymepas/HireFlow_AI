import {
  ANALYSIS_ABANDONED_AFTER_MS,
  ANALYSIS_DEADLINE_MS,
  type AnalyzeJobBody,
  type Job,
  type JobAnalysisResponse,
  type JobDetail,
} from "@hireflow/shared";
import { ApiRequestError } from "@/lib/api-client";

/**
 * The API stops waiting for the AI service at its deadline, and then needs a moment to save
 * the result. Giving up sooner would leave an analysis running that nobody is waiting for.
 */
export const ANALYSIS_TIMEOUT_MS = ANALYSIS_DEADLINE_MS + 60_000;
/** Reading a job does not wait for the AI service. */
export const RELOAD_TIMEOUT_MS = 30_000;

export type AnalysisFailure =
  /** The API turned the request down before any analysis. */
  | { kind: "refused"; message: string }
  /** The analysis ran and failed. */
  | { kind: "failed"; message: string }
  /** The job is not in a state that allows an analysis. */
  | { kind: "conflict" }
  | { kind: "missing" }
  /** The analysis may have finished, or may still be running: no clear answer came back. */
  | { kind: "unconfirmed" };

export interface Notice {
  tone: "info" | "error";
  text: string;
  /** Moves the focus to the note, because the button that led to it can be far below. */
  takesFocus?: boolean;
}

/** Explains a failed request to analyze a job, without guessing what the server did. */
export function explainAnalysisFailure(error: unknown): AnalysisFailure {
  // This includes a timeout.
  if (!(error instanceof ApiRequestError)) return { kind: "unconfirmed" };

  switch (error.code) {
    case "NOT_FOUND":
      return { kind: "missing" };
    case "CONFLICT":
      return { kind: "conflict" };
    case "AI_UNAVAILABLE":
      return {
        kind: "failed",
        message:
          "The AI service could not be reached, so this description was not analyzed. Wait a moment before you try again.",
      };
    case "AI_INVALID_OUTPUT":
      return {
        kind: "failed",
        message:
          "The AI service did not return a usable answer, so nothing from it was saved. Another attempt may work.",
      };
    case "UNAUTHENTICATED":
      return refused("Your sign-in was not accepted. Sign out, then sign in again to continue.");
    case "FORBIDDEN":
    case "WORKSPACE_REQUIRED":
      return refused(
        "You do not have access to this workspace. Ask your administrator to check your access.",
      );
    case "NOT_IMPLEMENTED":
      return refused("This server cannot analyze job descriptions yet.");
    case "NOT_CONFIGURED":
      return refused("This server is not set up to analyze jobs. Tell your administrator.");
    case "AUTH_UNAVAILABLE":
      return refused("Your sign-in could not be checked just now. Try again in a moment.");
  }

  const { status } = error;
  if (status !== undefined && status >= 400 && status < 500) {
    return refused("The server did not accept this request. Try again.");
  }
  // No answer, a server error, or a success that could not be read.
  return { kind: "unconfirmed" };
}

const refused = (message: string): AnalysisFailure => ({ kind: "refused", message });

/**
 * True while the requirements from an analysis wait for a recruiter. An analysis never
 * approves them, so the job stays a DRAFT. Only the approval makes it READY.
 */
export const awaitsApproval = ({ job, requirements }: JobDetail) =>
  job.status === "DRAFT" && requirements.length > 0;

/**
 * The status to show. An analysis that never ended, for example because the server
 * stopped, counts as failed once the API allows another one.
 */
export const statusOf = ({ status, updatedAt }: Job): Job["status"] =>
  status === "ANALYZING" && Date.now() - Date.parse(updatedAt) > ANALYSIS_ABANDONED_AFTER_MS
    ? "FAILED"
    : status;

/**
 * True until a recruiter approves the requirements. The API has the last word: it answers
 * CONFLICT when evidence or interview questions already depend on them.
 */
export function canAnalyze({ job }: JobDetail): boolean {
  const status = statusOf(job);
  return status === "FAILED" || status === "DRAFT";
}

/**
 * What to send. The IDs say which requirements this page shows. The API replaces only
 * those, so a tab from before another analysis cannot replace a newer list by accident.
 */
export const analysisRequest = ({ requirements }: JobDetail): { body?: AnalyzeJobBody } =>
  requirements.length > 0
    ? { body: { replaceUnapproved: true, requirementIds: requirements.map(({ id }) => id) } }
    : {};

export const WHY_DISCARDED =
  "because the description does not clearly ask for them or their wording cannot be used";

/** What to say about the answer to an analysis. */
export function describeResult(detail: JobAnalysisResponse): Notice {
  const { discarded } = detail;
  const kept = detail.requirements.length;
  if (detail.job.status === "DRAFT" && discarded > 0) {
    const were = discarded === 1 ? "was" : "were";
    return {
      tone: "info",
      text:
        kept === 0
          ? `Analysis finished, but no requirements were kept. ${discarded} ${were} discarded, ${WHY_DISCARDED}. Check the description yourself.`
          : `Analysis finished. ${kept} ${kept === 1 ? "requirement" : "requirements"} kept, waiting for a recruiter's approval. ${discarded} ${discarded === 1 ? "other" : "others"} ${were} discarded, ${WHY_DISCARDED}. This list may be incomplete, so compare it with the description.`,
    };
  }
  // Only the answer itself shows this. Read again, the job looks like one never analyzed.
  if (detail.job.status === "DRAFT" && detail.requirements.length === 0) {
    return {
      tone: "info",
      text: "Analysis finished. No requirements were found in this description.",
    };
  }
  return describeJob(detail);
}

/** What to say about a job that the server has just described. */
export function describeJob({ job, requirements }: JobDetail): Notice {
  switch (statusOf(job)) {
    case "DRAFT": {
      const count = requirements.length;
      if (count === 0) return { tone: "info", text: "Job reloaded. It has no requirements yet." };
      return {
        tone: "info",
        text: `Analysis finished. ${count} ${count === 1 ? "requirement" : "requirements"} found, waiting for a recruiter's approval.`,
      };
    }
    case "READY":
      return { tone: "info", text: "Job reloaded. It is ready: its requirements are approved." };
    case "ANALYZING":
      return { tone: "info", text: "The analysis is still running. Check again in a minute." };
    case "FAILED":
      return { tone: "error", text: "The last analysis of this description failed." };
    case "ARCHIVED":
      return { tone: "info", text: "Job reloaded. It is archived, so it cannot be analyzed." };
  }
}

export const RELOAD_FAILED: Notice = {
  tone: "error",
  text: "The job could not be reloaded, so the details below may be out of date. Check your connection, then check the job again.",
};
export const JOB_GONE: Notice = {
  tone: "error",
  text: "This job no longer exists, so it was not analyzed.",
};

/**
 * What to say after a failure, and whether the job must be checked before another analysis
 * is offered. `after` is the job as read after the failure, or undefined if that failed too.
 */
export function afterFailure(
  failure: Exclude<AnalysisFailure, { kind: "missing" }>,
  before: JobDetail,
  after: JobDetail | undefined,
): { notice: Notice; mustCheck: boolean } {
  switch (failure.kind) {
    case "refused":
    case "failed":
      return { notice: { tone: "error", text: failure.message }, mustCheck: false };
    case "conflict":
      // Analyzed in the meantime, for example in another tab.
      if (after && awaitsApproval(after) && hasNewRequirements(before, after)) return { notice: describeJob(after), mustCheck: false };
      return {
        notice: {
          tone: "error",
          text: "This job cannot be analyzed right now. An analysis may already be running, or evidence or interview questions may already depend on its requirements.",
        },
        // Asking again at once would only get the same answer.
        mustCheck: !after || canAnalyze(after),
      };
    case "unconfirmed":
      if (!after) {
        return {
          notice: {
            tone: "error",
            text: "We could not confirm whether the analysis finished, and the job could not be reloaded. The details below may be out of date. Check the job before you analyze it again.",
          },
          mustCheck: true,
        };
      }
      if (hasMoved(before, after)) return { notice: describeJob(after), mustCheck: false };
      return {
        notice: {
          tone: "error",
          text: "We did not get an answer to the last analysis request. The job has been reloaded and shows no new result, so you can analyze it again.",
        },
        mustCheck: false,
      };
  }
}

/** Every analysis saves its requirements under new IDs. */
export const hasNewRequirements = (before: JobDetail, after: JobDetail) => {
  const known = new Set(before.requirements.map(({ id }) => id));
  return after.requirements.length !== known.size || after.requirements.some(({ id }) => !known.has(id));
};

/**
 * True when an analysis ended or is running since `before` was read. An analyzed job is
 * still a DRAFT. One that kept its requirements was not analyzed successfully, although a
 * failed attempt to replace them changes its `updatedAt`.
 */
const hasMoved = (before: JobDetail, after: JobDetail) =>
  after.job.status !== before.job.status ||
  hasNewRequirements(before, after) ||
  (after.requirements.length === 0 && after.job.updatedAt !== before.job.updatedAt);

export interface Analysis {
  /** The job when the analysis was requested. */
  before: JobDetail;
  /** Never rejects. */
  answer: Promise<{ detail: JobAnalysisResponse } | { failure: AnalysisFailure }>;
}

/** Outlives the screen, so leaving a job and coming back does not offer a second analysis. */
const running = new Map<string, Analysis>();

export const runningAnalysis = (key: string) => running.get(key) ?? null;

/** Sends a request, or returns the one that is already running for the same key. */
export function startAnalysis(
  key: string,
  before: JobDetail,
  send: () => Promise<JobAnalysisResponse>,
): Analysis {
  const existing = running.get(key);
  if (existing) return existing;
  const answer = send()
    .then(
      (detail) => ({ detail }),
      (error: unknown) => ({ failure: explainAnalysisFailure(error) }),
    )
    .finally(() => running.delete(key));
  const analysis = { before, answer };
  running.set(key, analysis);
  return analysis;
}
