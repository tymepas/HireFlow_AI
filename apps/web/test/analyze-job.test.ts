import {
  ANALYSIS_ABANDONED_AFTER_MS,
  ANALYSIS_DEADLINE_MS,
  ApiErrorCodeSchema,
  endpoints,
  type Job,
  type JobAnalysisResponse,
  type JobDetail,
} from "@hireflow/shared";
import { jobDetailFixture, jobFixture } from "@hireflow/shared/fixtures";
import { describe, expect, it, vi } from "vitest";
import {
  afterFailure,
  analysisRequest,
  ANALYSIS_TIMEOUT_MS,
  awaitsApproval,
  canAnalyze,
  describeJob,
  describeResult,
  explainAnalysisFailure,
  runningAnalysis,
  startAnalysis,
  statusOf,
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
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const running = job({ status: "ANALYZING", updatedAt: ago(0) });
const abandoned = job({ status: "ANALYZING", updatedAt: ago(ANALYSIS_ABANDONED_AFTER_MS + 1_000) });

/** The answer to an analysis, which also counts what was discarded. */
const answerOf = (detail: JobDetail, discarded = 0): JobAnalysisResponse => ({ ...detail, discarded, discardedSources: [] });

describe("ANALYSIS_TIMEOUT_MS", () => {
  it("outlasts the API's own deadline", () => {
    expect(ANALYSIS_TIMEOUT_MS).toBeGreaterThan(ANALYSIS_DEADLINE_MS);
    // While this page waits, the API must not let another analysis take over.
    expect(ANALYSIS_TIMEOUT_MS).toBeLessThan(ANALYSIS_ABANDONED_AFTER_MS);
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
  it("offers an analysis until the requirements are approved", () => {
    expect(canAnalyze(draft)).toBe(true);
    expect(canAnalyze(job({ status: "FAILED" }))).toBe(true);
    expect(canAnalyze(analyzed)).toBe(true);
    expect(canAnalyze(job({ status: "READY" }))).toBe(false);
    expect(canAnalyze(jobDetailFixture)).toBe(false);
    expect(canAnalyze(running)).toBe(false);
    expect(canAnalyze(job({ status: "ARCHIVED" }))).toBe(false);
  });
});

describe("analysisRequest", () => {
  it("allows replacing only requirements that the page shows", () => {
    expect(analysisRequest(draft)).toEqual({});
    const requirementIds = analyzed.requirements.map(({ id }) => id);
    expect(requirementIds).toHaveLength(5);
    expect(analysisRequest(analyzed)).toEqual({ body: { replaceUnapproved: true, requirementIds } });
  });

  it("sends what the shared contract accepts", () => {
    const { body } = analysisRequest(analyzed);
    expect(endpoints.analyzeJob.body.parse(body)).toEqual(body);
  });
});

describe("an analysis that never ended", () => {
  it("counts as failed once the API allows another one", () => {
    expect(statusOf(running.job)).toBe("ANALYZING");
    expect(describeJob(running).text).toMatch(/still running/);
    expect(statusOf(abandoned.job)).toBe("FAILED");
    expect(canAnalyze(abandoned)).toBe(true);
    expect(describeJob(abandoned).text).toMatch(/failed/);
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
    expect(describeResult(answerOf(draft)).text).toMatch(/No requirements were found/);
  });

  it("otherwise describes the job", () => {
    expect(describeResult(answerOf(analyzed)).text).toBe(FOUND);
    const failed = job({ status: "FAILED" });
    expect(describeResult(answerOf(failed))).toEqual(describeJob(failed));
  });

  it("counts what was discarded, and does not call the list complete", () => {
    const { text } = describeResult(answerOf(analyzed, 9));
    expect(text).toMatch(/^Analysis finished\. 5 requirements kept, waiting for a recruiter's approval\. 9 others were discarded, /);
    expect(text).toMatch(/may be incomplete/);
    expect(describeResult(answerOf(analyzed, 1)).text).toMatch(/ 1 other was discarded, /);
    const none = describeResult(answerOf(draft, 2)).text;
    expect(none).toMatch(/no requirements were kept\. 2 were discarded, /);
    expect(none).not.toMatch(/No requirements were found/);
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
    expect(text(draft, running)).toMatch(/still running/);
    expect(text(draft, job({ status: "FAILED" }))).toMatch(/failed/);
    // No requirements before or after. Only the time tells them apart.
    expect(text(draft, job({ status: "DRAFT", updatedAt: LATER }))).toMatch(/no requirements yet/);
  });

  it("asks for a check after a conflict, unless nothing could be analyzed anyway", () => {
    const conflict = { kind: "conflict" } as const;
    expect(afterFailure(conflict, draft, undefined).mustCheck).toBe(true);
    expect(afterFailure(conflict, draft, draft).mustCheck).toBe(true);
    expect(afterFailure(conflict, draft, job({ status: "ARCHIVED" })).mustCheck).toBe(false);
    // Analyzed in another tab: the result matters, not the refusal.
    expect(afterFailure(conflict, draft, analyzed)).toEqual({
      notice: { tone: "info", text: FOUND },
      mustCheck: false,
    });
  });

  describe("when a draft was analyzed again", () => {
    const again = job(
      { status: "DRAFT", updatedAt: LATER },
      analyzed.requirements.map((item) => ({ ...item, id: crypto.randomUUID() })),
    );
    // A failed attempt gives the job a later time, but keeps its requirements.
    const kept = { ...analyzed, job: { ...analyzed.job, updatedAt: LATER } };

    it("does not call the old requirements a new result", () => {
      expect(afterFailure(unconfirmed, analyzed, kept).notice.text).toMatch(/shows no new result/);
      expect(afterFailure(unconfirmed, analyzed, again).notice.text).toBe(FOUND);
    });

    it("explains a refusal, for example because evidence depends on them", () => {
      const { notice, mustCheck } = afterFailure({ kind: "conflict" }, analyzed, kept);
      expect(notice.text).toMatch(/evidence or interview questions may already depend/);
      expect(mustCheck).toBe(true);
      expect(afterFailure({ kind: "conflict" }, analyzed, again).notice.text).toBe(FOUND);
    });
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
    let answer = (_detail: JobAnalysisResponse) => {};
    const send = vi.fn(() => new Promise<JobAnalysisResponse>((resolve) => (answer = resolve)));
    const first = startAnalysis("a", draft, send);
    expect(startAnalysis("a", draft, send)).toBe(first);
    expect(runningAnalysis("a")).toBe(first);
    expect(runningAnalysis("b")).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);

    answer(answerOf(analyzed));
    expect(await first.answer).toEqual({ detail: answerOf(analyzed) });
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
