import { ApproveRequirementsRequestSchema, endpoints, type Job, type JobDetail } from "@hireflow/shared";
import { jobDetailFixture, jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { describe, expect, it } from "vitest";
import {
  afterApprovalFailure,
  approvalRequest,
  explainApprovalFailure,
  isCorrected,
  missingText,
  reviewKey,
  wordingOf,
  type ApprovalFailure,
} from "@/features/jobs/approve-job";
import { ApiRequestError } from "@/lib/api-client";

const [first, second, ...others] = requirementFixtures;
if (!first || !second) throw new Error("The fixtures need two requirements");
const shown = requirementFixtures.map(({ id, updatedAt }) => ({ id, updatedAt }));
const corrected = (changes: object) => ({
  [first.id]: { removed: false as const, wording: { ...wordingOf({}, first), ...changes } },
});

describe("approvalRequest", () => {
  it("names every requirement and its version, and repeats no wording", () => {
    const request = approvalRequest(requirementFixtures, {});
    expect(request).toEqual({ requirements: shown, removed: [] });
    expect(ApproveRequirementsRequestSchema.safeParse(request).success).toBe(true);
  });

  it("sends only what was corrected, and lists what was removed", () => {
    const review = { ...corrected({ label: " TypeScript " }), [second.id]: { removed: true as const } };
    expect(approvalRequest(requirementFixtures, review)).toEqual({
      requirements: [{ ...shown[0], label: "TypeScript" }, ...shown.slice(2)],
      removed: [shown[1]],
    });
  });

  it("does not count a correction that was typed back", () => {
    expect(isCorrected(corrected({ label: `${first.label} ` }), first)).toBe(false);
    expect(isCorrected(corrected({ importance: "PREFERRED" }), first)).toBe(true);
    expect(isCorrected({}, first)).toBe(false);
    expect(approvalRequest([first], corrected({ label: first.label }))).toEqual({
      requirements: [shown[0]],
      removed: [],
    });
  });
});

it("finds empty text before anything is sent", () => {
  expect(missingText(requirementFixtures, {})).toEqual({});
  expect(Object.keys(missingText([first, second], corrected({ label: "  " })))).toEqual([first.id]);
  expect(missingText([first], corrected({ sourceExcerpt: "" }))[first.id]).toMatch(/passage/);
});

it("starts a new review when a requirement is another one or has changed", () => {
  const key = reviewKey(requirementFixtures);
  expect(reviewKey([...requirementFixtures])).toBe(key);
  expect(reviewKey([second, ...others])).not.toBe(key);
  expect(reviewKey([{ ...first, updatedAt: "2027-01-03T00:00:00.000Z" }, second, ...others])).not.toBe(key);
});

describe("explainApprovalFailure", () => {
  const request = approvalRequest(requirementFixtures, {});
  const explain = (...args: ConstructorParameters<typeof ApiRequestError>) =>
    explainApprovalFailure(new ApiRequestError(...args), request);

  it("knows every error that the contract names", () => {
    const named = endpoints.approveRequirements.errors.map((code) => [code, explain(code, "").kind]);
    expect(Object.fromEntries(named)).toEqual({ NOT_FOUND: "missing", CONFLICT: "conflict" });
  });

  it("puts each problem next to its requirement", () => {
    const details = [
      { path: "body.requirements.1.label", message: "Wrong words." },
      { path: "body.requirements.1.sourceExcerpt", message: "Not there." },
      { path: "body.requirements.99.label", message: "Unknown." },
      { path: "body", message: "Something else." },
    ];
    expect(explain("VALIDATION_ERROR", "", 400, "id", details)).toEqual({
      kind: "refused",
      message: expect.stringContaining("One requirement cannot be approved"),
      problems: { [second.id]: "Wrong words. Not there." },
    });
    expect(explain("VALIDATION_ERROR", "", 400)).toMatchObject({ kind: "refused", problems: {} });
  });

  it.each([
    ["UNAUTHENTICATED", 401],
    ["FORBIDDEN", 403],
    ["NOT_IMPLEMENTED", 501],
    ["AUTH_UNAVAILABLE", 503],
    ["INVALID_RESPONSE", 413],
  ] as const)("%s means that nothing was approved", (code, status) => {
    expect(explain(code, "", status)).toMatchObject({ kind: "refused", message: expect.stringMatching(/^Not approved\./) });
  });

  it("leaves the outcome open without a clear answer", () => {
    for (const [code, status] of [["NETWORK_ERROR", undefined], ["INTERNAL_ERROR", 500], ["INVALID_RESPONSE", 200]] as const) {
      expect(explain(code, "", status).kind).toBe("unconfirmed");
    }
    expect(explainApprovalFailure(new DOMException("", "TimeoutError"), request).kind).toBe("unconfirmed");
  });
});

describe("afterApprovalFailure", () => {
  const job = (changes: Partial<Job>, requirements = requirementFixtures): JobDetail => ({
    job: { ...jobFixture, ...changes },
    requirements,
  });
  const before = job({ status: "DRAFT" });
  const conflict: ApprovalFailure = { kind: "conflict" };
  const lost: ApprovalFailure = { kind: "unconfirmed" };

  it("calls a changed list stale", () => {
    for (const requirements of [[second, ...others], [{ ...first, updatedAt: "2027-01-03T00:00:00.000Z" }, second, ...others]]) {
      const result = afterApprovalFailure(conflict, before, job({ status: "DRAFT" }, requirements));
      expect(result.approval?.kind).toBe("stale");
      expect(result.notice.text).toMatch(/requirements changed/);
    }
  });

  it("blames the recruiter's change when the list is the same", () => {
    const result = afterApprovalFailure(conflict, before, before);
    expect(result).toMatchObject({ approval: { kind: "failed" }, mustCheck: false });
    expect(result.notice.text).toMatch(/already depend on/);
  });

  it("never claims that someone else's approval was this one", () => {
    expect(afterApprovalFailure(conflict, before, jobDetailFixture)).toMatchObject({
      approval: null,
      notice: { tone: "error", text: expect.stringMatching(/already approved, and your changes were not saved/) },
    });
    expect(afterApprovalFailure(lost, before, jobDetailFixture).notice.text).toMatch(/did not get an answer/);
  });

  it("explains a job that is no longer waiting", () => {
    const running = job({ status: "ANALYZING", updatedAt: new Date().toISOString() });
    expect(afterApprovalFailure(conflict, before, running).notice.text).toMatch(/being analyzed again/);
    expect(afterApprovalFailure(conflict, before, job({ status: "ARCHIVED" })).approval).toBeNull();
  });

  it("says that nothing was saved only when the job shows it", () => {
    expect(afterApprovalFailure(lost, before, before).notice.text).toMatch(/nothing was saved/);
    const unknown = afterApprovalFailure(lost, before, undefined);
    expect(unknown).toMatchObject({ approval: { kind: "unconfirmed" }, mustCheck: true });
    expect(unknown.notice.text).not.toMatch(/nothing was saved/);
  });
});
