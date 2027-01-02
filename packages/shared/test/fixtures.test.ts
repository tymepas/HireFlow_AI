import { describe, expect, it } from "vitest";
import type { z } from "zod";
import * as shared from "../src/index.js";
import * as fixtures from "../src/fixtures/index.js";

const cases: [string, z.ZodType, unknown][] = [
  ["workspace", shared.WorkspaceSchema, fixtures.workspaceFixture],
  ["current user", shared.CurrentUserSchema, fixtures.currentUserFixture],
  ["job detail", shared.JobDetailSchema, fixtures.jobDetailFixture],
  ["candidate detail", shared.CandidateDetailSchema, fixtures.candidateDetailFixture],
  ["map evidence", shared.MapEvidenceResponseSchema, fixtures.mapEvidenceFixture],
  ["ledger", shared.EvidenceLedgerSchema, fixtures.ledgerFixture],
  ["open proposal", shared.EvidenceChangeProposalSchema, fixtures.interviewProposalFixture],
  ["approved proposal", shared.EvidenceChangeProposalSchema, fixtures.approvedProposalFixture],
  ["rejected proposal", shared.EvidenceChangeProposalSchema, fixtures.rejectedProposalFixture],
  ["ledger after interview", shared.EvidenceLedgerSchema, fixtures.ledgerAfterInterviewFixture],
  ["history", shared.EvidenceRevisionSchema.array(), fixtures.evidenceHistoryFixture],
  ["interview detail", shared.InterviewDetailSchema, fixtures.interviewDetailFixture],
  ["report", shared.EvaluationReportSchema, fixtures.reportFixture],
  ["candidate query", shared.CandidateQueryResponseSchema, fixtures.candidateQueryFixture],
  ["audit events", shared.AuditEventSchema.array(), fixtures.auditEventFixtures],
];

describe("fixtures", () => {
  it.each(cases)("%s matches its schema", (_name, schema, value) => {
    expect(schema.parse(value)).toEqual(value);
  });

  it("only quotes text that exists in the synthetic sources", () => {
    const texts = new Map([
      [fixtures.fixtureIds.resume as string, fixtures.resumeText],
      [fixtures.fixtureIds.note as string, fixtures.interviewNoteFixture.text],
    ]);
    const profile = fixtures.candidateFixture.profile;
    const references = [
      ...fixtures.ledgerAfterInterviewFixture.items.flatMap((item) => item.sources),
      ...(profile?.skills ?? []).flatMap((entry) => entry.sources),
      ...(profile?.experience ?? []).flatMap((entry) => entry.sources),
      ...(profile?.education ?? []).flatMap((entry) => entry.sources),
      ...fixtures.candidateQueryFixture.matches.flatMap((match) =>
        match.findings.flatMap((finding) => finding.sources),
      ),
    ];
    expect(references.length).toBeGreaterThan(8);
    for (const ref of references) {
      const text = texts.get(ref.sourceDocumentId ?? ref.interviewNoteId);
      expect(text).toContain(ref.passage);
    }
    for (const requirement of fixtures.requirementFixtures) {
      expect(fixtures.jobDescriptionText).toContain(requirement.sourceExcerpt);
    }
  });

  it("covers every evidence state and a conflict", () => {
    const { items } = fixtures.ledgerFixture;
    expect(new Set(items.map((item) => item.state))).toEqual(
      new Set(shared.EvidenceStateSchema.options),
    );
    expect(items.some((item) => item.hasConflict)).toBe(true);
  });

  it("gives every source reference its own ID", () => {
    const ids = fixtures.ledgerAfterInterviewFixture.items.flatMap((item) =>
      item.sources.map((source) => source.id),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps the current evidence in step with its newest revision", () => {
    const current = fixtures.ledgerAfterInterviewFixture.items.find(
      (item) => item.id === fixtures.fixtureIds.evidence.kubernetes,
    );
    const newest = fixtures.evidenceHistoryFixture.at(-1);
    expect(current).toMatchObject({
      revision: newest?.revision,
      state: newest?.state,
      sources: newest?.sources,
    });
  });
});
