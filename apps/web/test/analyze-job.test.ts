import { ApiErrorCodeSchema, endpoints, type Job, type JobDetail } from "@hireflow/shared";
import { jobDetailFixture, jobFixture } from "@hireflow/shared/fixtures";
import { describe, expect, it, vi } from "vitest";
import {
  afterFailure,
  ANALYSIS_TIMEOUT_MS,
  awaitsApproval,
  canAnalyze,
  describeJob,
  describeResult,
  explainAnalysisFailure,
  runningAnalysis,
  startAnalysis,
} from "@/features/jobs/analyze-job";
import { CREATE_TIMEOUT_MS } from "@/features/jobs/create-job-timeout";
import { ApiRequestError } from "@/lib/api-client";

const job = (changes: Partial<Job> = {}, requirements: JobDetail["requirements"] = []) => ({
  job: { ...jobFixture, ...changes },
  requirements,
});
const draft = job({ status: "DRAFT" });
/** An analysis saves requirements and leaves the job a DRAFT. */
const analyzed = job({ status: "DRAFT" }, jobDetailFixture.requirements);
const FOUND = "Analysis finished. 5 requirements found, waiting for a recruiter's approval.";
const LATER = "2027-01-02T12:00:00.000Z";

describe("ANALYSIS_TIMEOUT_MS", () => {
  it("outlasts the API's three attempts of three minutes", () => {
    expect(ANALYSIS_TIMEOUT_MS).toBeGreaterThan(3 * 180_000);
    expect(ANALYSIS_TIMEOUT_MS).not.toBe(CREATE_TIMEOUT_MS);
  });
});

describe("explainAnalysisFailure", () => {
  const kind = (...args: ConstructorParameters<typeof ApiRequestError>) =>
    explainAnalysisFailure(new ApiRequestError(...args)).kind;

  it("knows every error that the contract names", () => {
    const named = Object.fromEntries(
      endpoints.analyzeJob.errors.map((code) => [code, kind(code, "", 500)]),
    );
    expect(named).toEqual({
      NOT_FOUND: "missing",
      AI_UNAVAILABLE: "failed",
      AI_INVALID_OUTPUT: "failed",
      CONFLICT: "conflict",
    });
  });

  it.each([
    ["UNAUTHENTICATED", 401],
    ["FORBIDDEN", 403],
    ["WORKSPACE_REQUIRED", 400],
    ["NOT_IMPLEMENTED", 501],
    ["NOT_CONFIGURED", 503],
    ["AUTH_UNAVAILABLE", undefined],
    ["INVALID_RESPONSE", 429],
  ] as const)("%s (%s) means that no analysis was started", (code, status) => {
    expect(kind(code, "", status)).toBe("refused");
  });

  it.each([
    ["NETWORK_ERROR", undefined],
    ["INTERNAL_ERROR", 500],
    ["INVALID_RESPONSE", 200],
    ["INVALID_RESPONSE", 504],
  ] as const)("%s (%s) leaves the outcome open", (code, status) => {
    expect(kind(code, "", status)).toBe("unconfirmed");
  });

  it("leaves the outcome open after a timeout or an unknown error", () => {
    const timeout = new DOMException("Too slow", "TimeoutError");
    expect(explainAnalysisFailure(timeout)).toEqual({ kind: "unconfirmed" });
    expect(explainAnalysisFailure(new TypeError("boom"))).toEqual({ kind: "unconfirmed" });
  });

  it("gives each refusal and AI failure its own message", () => {
    const messages = ApiErrorCodeSchema.options
      .map((code) => explainAnalysisFailure(new ApiRequestError(code, "", 503)))
      .flatMap((failure) => ("message" in failure ? [failure.message] : []));
    // FORBIDDEN and WORKSPACE_REQUIRED share one.
    expect(new Set(messages).size).toBe(messages.length - 1);
  });
});

describe("awaitsApproval", () => {
  it("is true only for a draft that has requirements", () => {
    expect(awaitsApproval(analyzed)).toBe(true);
    expect(awaitsApproval(draft)).toBe(false);
    // READY means that a recruiter has approved them.
    expect(awaitsApproval(jobDetailFixture)).toBe(false);
  });
});

describe("canAnalyze", () => {
  it("offers an analysis only where there is nothing to replace", () => {
    expect(canAnalyze(draft)).toBe(true);
    expect(canAnalyze(job({ status: "FAILED" }))).toBe(true);
    expect(canAnalyze(analyzed)).toBe(false);
    expect(canAnalyze(job({ status: "READY" }))).toBe(false);
    expect(canAnalyze(jobDetailFixture)).toBe(false);
    expect(canAnalyze(job({ status: "ANALYZING" }))).toBe(false);
    expect(canAnalyze(job({ status: "ARCHIVED" }))).toBe(false);
  });
});

describe("describeJob", () => {
  it("counts a draft's requirements and says that they are not approved", () => {
    const [first] = jobDetailFixture.requirements;
    if (!first) throw new Error("The fixture has no requirements");
    expect(describeJob(analyzed).text).toBe(FOUND);
    expect(describeJob(job({ status: "DRAFT" }, [first])).text).toMatch(/ 1 requirement found, /);
  });

  it("calls requirements approved only when the job is READY", () => {
    expect(describeJob(jobDetailFixture).text).toMatch(/requirements are approved/);
    for (const status of ["DRAFT", "ANALYZING", "FAILED", "ARCHIVED"] as const) {
      const { text } = describeJob(job({ status }, jobDetailFixture.requirements));
      expect(text, status).not.toMatch(/approved|is ready/);
    }
  });

  it("does not guess whether a draft without requirements was analyzed", () => {
    expect(describeJob(draft).text).toBe("Job reloaded. It has no requirements yet.");
  });
});

describe("describeResult", () => {
  it("says when the analysis found nothing, which only its answer can show", () => {
    expect(describeResult(draft).text).toMatch(/No requirements were found/);
  });

  it("otherwise describes the job", () => {
    expect(describeResult(analyzed).text).toBe(FOUND);
    expect(describeResult(job({ status: "FAILED" }))).toEqual(describeJob(job({ status: "FAILED" })));
  });
});

describe("afterFailure", () => {
  const unconfirmed = { kind: "unconfirmed" } as const;

  it("asks for a check when the outcome is open and the job could not be read", () => {
    expect(afterFailure(unconfirmed, draft, undefined).mustCheck).toBe(true);
  });

  it("offers another attempt once the job was read and has not changed", () => {
    const { notice, mustCheck } = afterFailure(unconfirmed, draft, draft);
    expect(mustCheck).toBe(false);
    expect(notice.text).toMatch(/did not get an answer/);
  });

  it("reports what the server did when the job has changed", () => {
    const text = (before: JobDetail, after: JobDetail) =>
      afterFailure(unconfirmed, before, after).notice.text;
    // Still a DRAFT with the same time. Only the requirements tell them apart.
    expect(text(draft, analyzed)).toBe(FOUND);
    expect(text(draft, job({ status: "ANALYZING" }))).toMatch(/still running/);
    expect(text(draft, job({ status: "FAILED" }))).toMatch(/failed/);
    // No requirements before or after. Only the time tells them apart.
    expect(text(draft, job({ status: "DRAFT", updatedAt: LATER }))).toMatch(/no requirements yet/);
  });

  it("asks for a check after a conflict, unless nothing could be analyzed anyway", () => {
    const conflict = { kind: "conflict" } as const;
    expect(afterFailure(conflict, draft, undefined).mustCheck).toBe(true);
    expect(afterFailure(conflict, draft, draft).mustCheck).toBe(true);
    expect(afterFailure(conflict, draft, analyzed).mustCheck).toBe(false);
  });

  it("keeps the reason for a clear failure, also when the job could not be read", () => {
    const failed = { kind: "failed", message: "No luck." } as const;
    expect(afterFailure(failed, draft, undefined)).toEqual({
      notice: { tone: "error", text: "No luck." },
      mustCheck: false,
    });
  });
});

describe("startAnalysis", () => {
  it("sends one request at a time for each job, and another once it has ended", async () => {
    let answer = (_detail: JobDetail) => {};
    const send = vi.fn(() => new Promise<JobDetail>((resolve) => (answer = resolve)));
    const first = startAnalysis("a", draft, send);
    expect(startAnalysis("a", draft, send)).toBe(first);
    expect(runningAnalysis("a")).toBe(first);
    expect(runningAnalysis("b")).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);

    answer(analyzed);
    expect(await first.answer).toEqual({ detail: analyzed });
    expect(runningAnalysis("a")).toBeNull();
    expect(startAnalysis("a", draft, send)).not.toBe(first);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("explains a rejection instead of passing it on", async () => {
    const error = new ApiRequestError("CONFLICT", "", 409);
    const { answer } = startAnalysis("c", draft, () => Promise.reject(error));
    expect(await answer).toEqual({ failure: { kind: "conflict" } });
    expect(runningAnalysis("c")).toBeNull();
  });
});
