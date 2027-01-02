import { describe, expect, it } from "vitest";
import { jobDetailFixture } from "../src/fixtures/index.js";
import {
  buildPath,
  endpoints,
  MAX_DISCARDED_EXCERPT,
  MAX_DISCARDED_SOURCES,
  type EndpointContract,
} from "../src/index.js";

const all = Object.entries(endpoints) as [string, EndpointContract][];

describe("endpoint contracts", () => {
  it("has no duplicate method and path", () => {
    const keys = all.map(([, c]) => `${c.method} ${c.path.replace(/:\w+/g, ":x")}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(all)("%s is internally consistent", (_name, contract) => {
    expect(contract.params !== null).toBe(contract.path.includes(":"));
    expect(contract.response === null).toBe(contract.successStatus === 204);
    expect(contract.body !== null).toBe(contract.requestType === "json");
  });

  it("lists exactly the endpoints that are implemented", () => {
    const implemented = all.filter(([, c]) => c.status === "implemented").map(([name]) => name);
    expect(implemented).toEqual([
      "getHealth",
      "getCurrentUser",
      "createJob",
      "listJobs",
      "getJob",
      "analyzeJob",
      "approveRequirements",
      "uploadResumes",
      "listCandidates",
      "getCandidate",
      "processCandidate",
      "deleteCandidate",
      "mapEvidence",
      "getLedger",
      "getEvidenceHistory",
      "listEvidenceProposals",
      "getEvidenceProposal",
      "approveEvidenceProposal",
      "rejectEvidenceProposal",
      "listInterviews",
      "createInterview",
      "getInterview",
      "generateQuestions",
      "addNote",
      "proposeEvidenceFromNotes",
      "generateFollowUps",
      "createReport",
      "getReport",
      "queryCandidates",
      "listAuditEvents",
    ]);
  });

  it("requires workspace membership everywhere except health and the current user", () => {
    const open = all.filter(([, c]) => c.access !== "workspace").map(([n, c]) => [n, c.access]);
    expect(open).toEqual([
      ["getHealth", "public"],
      ["getCurrentUser", "user"],
    ]);
  });

  it("lets an analysis replace requirements only when asked to", () => {
    const { body, response } = endpoints.analyzeJob;
    expect(body.parse({})).toEqual({ replaceUnapproved: false, requirementIds: [] });
    // Clients from before `requirementIds` still send a valid request.
    expect(body.parse({ replaceUnapproved: true })).toEqual({ replaceUnapproved: true, requirementIds: [] });
    const requirementIds = jobDetailFixture.requirements.map(({ id }) => id);
    expect(body.parse({ replaceUnapproved: true, requirementIds }).requirementIds).toEqual(requirementIds);
    for (const wrong of ["x", ["x"], [1], null, Array.from({ length: 501 }, () => requirementIds[0])]) {
      expect(body.safeParse({ requirementIds: wrong }).success).toBe(false);
    }
    expect(body.safeParse({ force: true }).success).toBe(false);
    // A client must be able to say that the list may be incomplete.
    expect(response.safeParse(jobDetailFixture).success).toBe(false);
    expect(response.safeParse({ ...jobDetailFixture, discarded: 2 }).success).toBe(false);
    expect(response.safeParse({ ...jobDetailFixture, discarded: 2, discardedSources: [] }).success).toBe(true);
  });

  it("returns discarded passages unchanged, and only a limited amount of them", () => {
    const { response } = endpoints.analyzeJob;
    const answer = (...discardedSources: unknown[]) =>
      response.safeParse({ ...jobDetailFixture, discarded: 50, discardedSources });
    const source = { excerpt: " Two  spaces\n", start: 3, truncated: false };
    expect(answer(source).data?.discardedSources).toEqual([source]);
    expect(answer({ ...source, excerpt: "x".repeat(MAX_DISCARDED_EXCERPT) }).success).toBe(true);
    for (const wrong of [{ excerpt: "x".repeat(MAX_DISCARDED_EXCERPT + 1) }, { excerpt: "" }, { start: -1 }]) {
      expect(answer({ ...source, ...wrong }).success).toBe(false);
    }
    const many = Array.from({ length: MAX_DISCARDED_SOURCES + 1 }, () => source);
    expect(answer(...many).success).toBe(false);
    expect(answer(...many.slice(1)).success).toBe(true);
  });

  it("builds paths and refuses missing parameters", () => {
    expect(buildPath(endpoints.getJob, { jobId: "a b" })).toBe("/api/v1/jobs/a%20b");
    expect(() => buildPath(endpoints.getJob)).toThrow(/jobId/);
  });
});
