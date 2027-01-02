import { describe, expect, it } from "vitest";
import { buildPath, endpoints, type EndpointContract } from "../src/index.js";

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

  it("builds paths and refuses missing parameters", () => {
    expect(buildPath(endpoints.getJob, { jobId: "a b" })).toBe("/api/v1/jobs/a%20b");
    expect(() => buildPath(endpoints.getJob)).toThrow(/jobId/);
  });
});
