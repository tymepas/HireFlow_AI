import { describe, expect, it } from "vitest";
import {
  CandidateFindingSchema,
  CandidateQueryResponseSchema,
  CandidateSchema,
  CreateProposalRequestSchema,
  EvaluationReportSchema,
  EVIDENCE_STATE_INFO,
  EvidenceChangeProposalSchema,
  evidenceClaimProblem,
  EvidenceRevisionSchema,
  EvidenceStateSchema,
  InterviewQuestionSchema,
  isProposalStale,
  ReviewProposalRequestSchema,
  ReviewStatusSchema,
  SourcePassageSchema,
  SourceReferenceSchema,
  type EvidenceState,
} from "../src/index.js";
import {
  approvedProposalFixture,
  candidateFixture,
  candidateQueryFixture,
  evidenceHistoryFixture,
  fixtureIds,
  interviewProposalFixture,
  interviewQuestionFixtures,
  ledgerAfterInterviewFixture,
  ledgerFixture,
  reportFixture,
} from "../src/fixtures/index.js";

describe("evidence", () => {
  it("has exactly the four agreed states", () => {
    expect(EvidenceStateSchema.options).toEqual(["supported", "partial", "unclear", "missing"]);
    expect(EvidenceStateSchema.safeParse("conflicting").success).toBe(false);
  });

  const valid: [EvidenceState, number, boolean, boolean][] = [
    // state, sources, conflict, valid
    ["supported", 0, false, false],
    ["supported", 1, false, true],
    ["supported", 1, true, false],
    ["supported", 2, true, true],
    ["partial", 0, false, false],
    ["partial", 1, false, true],
    ["unclear", 0, false, true],
    ["unclear", 2, true, true],
    ["missing", 0, false, true],
    ["missing", 1, false, false],
    ["missing", 2, true, false],
  ];
  it.each(valid)("%s with %i source(s), conflict %s: valid %s", (state, count, conflict, ok) => {
    const problem = evidenceClaimProblem({
      state,
      hasConflict: conflict,
      conflictExplanation: conflict ? "They disagree" : null,
      sources: Array.from({ length: count }),
    });
    expect(problem === null).toBe(ok);
  });

  it("needs an explanation exactly when there is a conflict", () => {
    const claim = { state: "unclear" as const, sources: [1, 2] };
    expect(
      evidenceClaimProblem({ ...claim, hasConflict: true, conflictExplanation: null }),
    ).not.toBeNull();
    expect(
      evidenceClaimProblem({ ...claim, hasConflict: false, conflictExplanation: "x" }),
    ).not.toBeNull();
  });

  it("explains that missing evidence is not a missing ability", () => {
    expect(EVIDENCE_STATE_INFO.missing.meaning).toContain("does not mean the candidate lacks");
  });
});

describe("source passages", () => {
  const reference = interviewProposalFixture.proposed.sources[0];

  it("carry every field a saved reference needs", () => {
    for (const source of ledgerFixture.items.flatMap((item) => item.sources)) {
      expect(source).toMatchObject({
        id: expect.any(String),
        sourceType: "resume",
        sourceDocumentId: fixtureIds.resume,
        candidateId: fixtureIds.candidate,
        requirementId: expect.any(String),
        passage: expect.any(String),
      });
    }
  });

  it("must match their source type", () => {
    expect(SourceReferenceSchema.safeParse(reference).success).toBe(true);
    expect(SourceReferenceSchema.safeParse({ ...reference, sourceType: "resume" }).success).toBe(
      false,
    );
  });

  it("cannot bring their own reference ID when submitted", () => {
    expect(SourcePassageSchema.safeParse(reference).success).toBe(false);
  });
});

describe("evidence change proposals", () => {
  it("keep review status separate from evidence state", () => {
    expect(ReviewStatusSchema.options).toEqual(["proposed", "approved", "rejected"]);
    expect(approvedProposalFixture).toMatchObject({
      reviewStatus: "approved",
      existingState: "missing",
      proposed: { state: "partial" },
    });
  });

  it("need a reviewer and a time once reviewed, and have neither before", () => {
    const parse = (change: object) =>
      EvidenceChangeProposalSchema.safeParse({ ...approvedProposalFixture, ...change }).success;
    expect(parse({})).toBe(true);
    expect(parse({ reviewerId: null })).toBe(false);
    expect(parse({ reviewedAt: null })).toBe(false);
    expect(parse({ reviewStatus: "proposed" })).toBe(false);
  });

  it("are stale only when their own item has changed", () => {
    const find = (ledger: typeof ledgerFixture) =>
      ledger.items.find((item) => item.id === interviewProposalFixture.evidenceItemId) ?? {
        revision: 0,
      };
    expect(isProposalStale(interviewProposalFixture, find(ledgerFixture))).toBe(false);
    expect(isProposalStale(interviewProposalFixture, find(ledgerAfterInterviewFixture))).toBe(true);
  });

  it("do not let a client name the reviewer", () => {
    expect(ReviewProposalRequestSchema.parse({})).toEqual({ explanation: null });
    expect(
      ReviewProposalRequestSchema.safeParse({ reviewerId: fixtureIds.reviewer }).success,
    ).toBe(false);
  });

  it("from a recruiter need the revision they read and a reason", () => {
    const draft = {
      state: "missing",
      summary: "Nothing found",
      hasConflict: false,
      conflictExplanation: null,
      sources: [],
    };
    expect(CreateProposalRequestSchema.safeParse(draft).success).toBe(false);
    expect(
      CreateProposalRequestSchema.safeParse({ ...draft, reason: "Typo", expectedRevision: 2 })
        .success,
    ).toBe(true);
  });

  it("are the only source of revisions after the first", () => {
    const [, second] = evidenceHistoryFixture;
    expect(EvidenceRevisionSchema.safeParse({ ...second, approvedBy: null }).success).toBe(false);
    expect(EvidenceRevisionSchema.safeParse({ ...second, proposalId: null }).success).toBe(false);
  });
});

describe("candidate query findings", () => {
  const [match] = candidateQueryFixture.matches;
  const finding = match?.findings[0];
  const parse = (change: object) =>
    CandidateFindingSchema.safeParse({ ...finding, ...change }).success;

  it("need sources for every claim about a candidate", () => {
    expect(parse({})).toBe(true);
    expect(parse({ sources: [] })).toBe(false);
    expect(parse({ sources: [], state: "missing" })).toBe(true);
  });

  it("cannot pass off a resume claim as an approved ledger entry", () => {
    expect(parse({ basis: "RESUME" })).toBe(false);
    expect(parse({ basis: "RESUME", requirement: null, state: null })).toBe(true);
    expect(parse({ requirement: null })).toBe(false);
  });

  it.each(["score", "rank", "recommendation"])("have no place for a %s", (field) => {
    expect(
      CandidateQueryResponseSchema.safeParse({ ...candidateQueryFixture, [field]: 1 }).success,
    ).toBe(false);
  });
});

describe("human decision boundary", () => {
  it.each(["recommendation", "score", "rank", "decision"])("rejects %s on a report", (field) => {
    expect(EvaluationReportSchema.safeParse({ ...reportFixture, [field]: "x" }).success).toBe(
      false,
    );
  });

  it("has no hiring outcome among candidate statuses", () => {
    expect(CandidateSchema.safeParse({ ...candidateFixture, status: "REJECTED" }).success).toBe(
      false,
    );
  });
});

it("ties follow-up questions to the note that prompted them", () => {
  const [initial, , followUp] = interviewQuestionFixtures;
  expect(InterviewQuestionSchema.safeParse({ ...followUp, triggerNoteId: null }).success).toBe(
    false,
  );
  expect(
    InterviewQuestionSchema.safeParse({ ...initial, triggerNoteId: followUp?.triggerNoteId })
      .success,
  ).toBe(false);
});
