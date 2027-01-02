import type { JobDetail } from "@hireflow/shared";
import { ApiRequestError } from "@/lib/api-client";

/**
 * The API allows the AI service three attempts of three minutes each, with short pauses
 * between them. See anthropic.provider.ts. Giving up sooner would leave an analysis
 * running that nobody is waiting for.
 */
export const ANALYSIS_TIMEOUT_MS = 10 * 60_000;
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
 * Drafts that already have requirements are left alone: another analysis would replace
 * them. So are READY jobs, whose requirements are approved. The API has the last word,
 * and answers CONFLICT when it does not allow one.
 */
export function canAnalyze(detail: JobDetail): boolean {
  const { status } = detail.job;
  return status === "FAILED" || (status === "DRAFT" && !awaitsApproval(detail));
}

/** What to say about the answer to an analysis. */
export function describeResult(detail: JobDetail): Notice {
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
  switch (job.status) {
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
      return {
        notice: {
          tone: "error",
          text: "This job cannot be analyzed right now. An analysis may already be running, or evidence may already be mapped to its requirements.",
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

/**
 * True when the server worked on the job after `before` was read. An analyzed job is still
 * a DRAFT, and saving requirements need not change the job's own `updatedAt`.
 */
const hasMoved = (before: JobDetail, after: JobDetail) =>
  after.job.status !== before.job.status ||
  after.job.updatedAt !== before.job.updatedAt ||
  after.requirements.length !== before.requirements.length;

export interface Analysis {
  /** The job when the analysis was requested. */
  before: JobDetail;
  /** Never rejects. */
  answer: Promise<{ detail: JobDetail } | { failure: AnalysisFailure }>;
}

/** Outlives the screen, so leaving a job and coming back does not offer a second analysis. */
const running = new Map<string, Analysis>();

export const runningAnalysis = (key: string) => running.get(key) ?? null;

/** Sends a request, or returns the one that is already running for the same key. */
export function startAnalysis(
  key: string,
  before: JobDetail,
  send: () => Promise<JobDetail>,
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
