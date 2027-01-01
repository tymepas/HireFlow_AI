import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { EvidenceChangeProposal } from "@hireflow/shared";
import {
  approvedProposalFixture,
  candidateFixture,
  fixtureIds,
  interviewNoteFixture,
  interviewProposalFixture,
  interviewQuestionFixtures,
  interviewSessionFixture,
  jobFixture,
  ledgerAfterInterviewFixture,
  newLedgerFixture,
  requirementFixtures,
  resumeDocumentFixture,
  resumeProposalFixtures,
  workspaceFixture,
} from "@hireflow/shared/fixtures";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { approveProposal, rejectProposal } from "../src/repositories/evidence.repository.js";
import { createPrismaClient } from "../src/repositories/prisma.js";

/**
 * Runs the real migration and Prisma client against in-process PostgreSQL
 * (PGlite). No external database is used, so Supabase itself is not covered.
 * The tests share one database and run in order.
 */
const migration = readFileSync(
  new URL("../prisma/migrations/20270102000000_init/migration.sql", import.meta.url),
  "utf8",
);

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;

/** Maps the API shape to database columns. */
const proposalRow = (proposal: EvidenceChangeProposal) => {
  const { proposed, ...rest } = proposal;
  return {
    ...rest,
    proposedState: proposed.state,
    proposedSummary: proposed.summary,
    proposedHasConflict: proposed.hasConflict,
    proposedConflictExplanation: proposed.conflictExplanation,
    sourceReferenceIds: proposed.sources.map((source) => source.id),
  };
};

const review = (proposalId: string, explanation: string | null = null) => ({
  workspaceId: fixtureIds.workspace,
  proposalId,
  reviewerId: fixtureIds.reviewer,
  explanation,
  requestId: "test-request",
});

const getItem = (id: string) => prisma.evidenceItem.findUniqueOrThrow({ where: { id } });
const getLedger = () =>
  prisma.evidenceLedger.findUniqueOrThrow({ where: { id: fixtureIds.ledger } });
const getProposal = (id: string) =>
  prisma.evidenceChangeProposal.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(migration);
  server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  await server.start();
  // PGlite serves one connection at a time.
  prisma = createPrismaClient(
    `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`,
    1,
  );

  await prisma.workspace.createMany({
    data: [
      workspaceFixture,
      { id: fixtureIds.otherWorkspace, name: "Other", slug: "other-workspace" },
    ],
  });
  await prisma.job.create({ data: jobFixture });
  await prisma.jobRequirement.createMany({ data: requirementFixtures });
  const { profile, ...candidate } = candidateFixture;
  await prisma.candidate.create({ data: { ...candidate, profile: profile ?? undefined } });
  await prisma.sourceDocument.create({
    data: { ...resumeDocumentFixture, storagePath: "synthetic/resume.txt" },
  });

  const { items, ...ledger } = newLedgerFixture;
  await prisma.evidenceLedger.create({ data: ledger });
  await prisma.evidenceItem.createMany({
    data: items.map(({ sources: _sources, ...item }) => item),
  });
  await prisma.evidenceRevision.createMany({
    data: items.map(({ id, workspaceId, revision, state, summary, origin }) => ({
      workspaceId,
      evidenceItemId: id,
      revision,
      state,
      summary,
      origin,
      reason: "Ledger created",
    })),
  });

  const { jobId: _jobId, candidateId: _candidateId, ...session } = interviewSessionFixture;
  await prisma.interviewSession.create({ data: session });
  const [initialQuestion] = interviewQuestionFixtures;
  if (initialQuestion) await prisma.interviewQuestion.create({ data: initialQuestion });
  await prisma.interviewNote.create({ data: interviewNoteFixture });

  const proposals = [...resumeProposalFixtures, interviewProposalFixture];
  await prisma.sourceReference.createMany({
    data: proposals.flatMap((proposal) => proposal.proposed.sources),
  });
  await prisma.evidenceChangeProposal.createMany({ data: proposals.map(proposalRow) });
}, 60_000);

afterAll(async () => {
  await prisma?.$disconnect();
  await server?.stop();
  await db?.close();
});

describe("reviewing proposals", () => {
  const { kubernetes } = fixtureIds.proposals;

  it("leaves the ledger alone while proposals are open", async () => {
    const states = await prisma.evidenceItem.findMany({ select: { state: true, revision: true } });
    expect(states).toHaveLength(5);
    expect(states.every((item) => item.state === "missing" && item.revision === 1)).toBe(true);
  });

  it("hides proposals from other workspaces", async () => {
    const other = { ...review(kubernetes), workspaceId: fixtureIds.otherWorkspace };
    await expect(approveProposal(prisma, other)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(rejectProposal(prisma, other)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getProposal(kubernetes)).reviewStatus).toBe("proposed");
  });

  it("applies several approvals in a row and ends at the fixture ledger", async () => {
    for (const proposal of [...resumeProposalFixtures, interviewProposalFixture]) {
      await approveProposal(prisma, review(proposal.id));
    }
    expect((await getLedger()).version).toBe(ledgerAfterInterviewFixture.version);
    for (const expected of ledgerAfterInterviewFixture.items) {
      expect(await getItem(expected.id)).toMatchObject({
        revision: expected.revision,
        state: expected.state,
        summary: expected.summary,
        hasConflict: expected.hasConflict,
        conflictExplanation: expected.conflictExplanation,
        sourceReferenceIds: expected.sources.map((source) => source.id),
      });
    }
  });

  it("records who approved what, keeping the earlier revision", async () => {
    const history = await prisma.evidenceRevision.findMany({
      where: { evidenceItemId: fixtureIds.evidence.kubernetes },
      orderBy: { revision: "asc" },
    });
    expect(history).toMatchObject([
      { revision: 1, state: "missing", proposalId: null, approvedBy: null },
      { revision: 2, state: "partial", proposalId: kubernetes, approvedBy: fixtureIds.reviewer },
    ]);
    expect(await getProposal(kubernetes)).toMatchObject({
      reviewStatus: approvedProposalFixture.reviewStatus,
      reviewerId: fixtureIds.reviewer,
      reviewedAt: expect.any(Date),
    });
    const audit = await prisma.auditEvent.findFirst({ where: { entityId: kubernetes } });
    expect(audit).toMatchObject({ action: "EVIDENCE_PROPOSAL_APPROVED", actorType: "RECRUITER" });
  });

  it("refuses a second review and changes nothing", async () => {
    const before = await getLedger();
    await expect(approveProposal(prisma, review(kubernetes))).rejects.toMatchObject({
      code: "PROPOSAL_ALREADY_REVIEWED",
    });
    await expect(rejectProposal(prisma, review(kubernetes))).rejects.toMatchObject({
      code: "PROPOSAL_ALREADY_REVIEWED",
    });
    expect((await getLedger()).version).toBe(before.version);
  });

  it("refuses a stale proposal, which can still be rejected", async () => {
    // Written against revision 1, but the item is now at revision 2.
    const { id } = await prisma.evidenceChangeProposal.create({
      data: { ...proposalRow(interviewProposalFixture), id: undefined },
    });
    const before = await getLedger();
    await expect(approveProposal(prisma, review(id))).rejects.toMatchObject({
      code: "PROPOSAL_STALE",
    });
    expect((await getProposal(id)).reviewStatus).toBe("proposed");
    expect((await getLedger()).version).toBe(before.version);
    expect(await prisma.auditEvent.count({ where: { entityId: id } })).toBe(0);

    await rejectProposal(prisma, review(id, "Out of date"));
    expect(await getProposal(id)).toMatchObject({
      reviewStatus: "rejected",
      reviewerExplanation: "Out of date",
    });
    expect(await getItem(fixtureIds.evidence.kubernetes)).toMatchObject({
      revision: 2,
      state: "partial",
    });
    expect((await getLedger()).version).toBe(before.version);
  });
});

// These use PGlite directly because its socket drops the connection after an SQL error.
describe("database rules", () => {
  const { workspace, otherWorkspace, job, candidate, session, requirements, evidence, proposals } =
    fixtureIds;

  it("rejects a row that points into another workspace", async () => {
    await expect(
      db.query(
        `INSERT INTO job_requirements
           (id, workspace_id, job_id, label, description, category, importance, position, source_excerpt, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'a', 'a', 'SKILL', 'REQUIRED', 99, 'a', now())`,
        [otherWorkspace, job],
      ),
    ).rejects.toThrow(/job_requirements_job_id_workspace_id_fkey/);
  });

  it("rejects an evidence change without an approved proposal", async () => {
    await expect(
      db.query(`UPDATE evidence_items SET state = 'unclear', revision = revision + 1 WHERE id = $1`, [
        evidence.typescript,
      ]),
    ).rejects.toThrow(/need an approved proposal/);
  });

  it("rejects a changed or reopened proposal", async () => {
    await expect(
      db.query(`UPDATE evidence_change_proposals SET review_status = 'proposed' WHERE id = $1`, [
        proposals.kubernetes,
      ]),
    ).rejects.toThrow(/already reviewed/);
  });

  const insertProposal = (columns: Record<string, string>) => {
    const values: Record<string, string> = {
      id: "gen_random_uuid()",
      workspace_id: `'${workspace}'`,
      ledger_id: `'${fixtureIds.ledger}'`,
      evidence_item_id: `'${evidence.typescript}'`,
      candidate_id: `'${candidate}'`,
      requirement_id: `'${requirements.typescript}'`,
      base_revision: "2",
      base_ledger_version: "6",
      existing_state: "'supported'",
      proposed_state: "'unclear'",
      proposed_summary: "'Summary'",
      reason: "'Reason'",
      origin: "'RECRUITER_EDIT'",
      ...columns,
    };
    return db.query(
      `INSERT INTO evidence_change_proposals (${Object.keys(values).join(", ")})
       VALUES (${Object.values(values).join(", ")})`,
    );
  };

  it("rejects proposal edits while it is open", async () => {
    await insertProposal({});
    await expect(
      db.query(
        `UPDATE evidence_change_proposals SET proposed_summary = 'Edited' WHERE review_status = 'proposed'`,
      ),
    ).rejects.toThrow(/content cannot change/);
  });

  it.each([
    ["support without a source", { proposed_state: "'supported'" }, /claim_check/],
    ["a conflict without sources", { proposed_has_conflict: "true" }, /claim_check/],
    [
      "an invented reference",
      { proposed_state: "'partial'", source_reference_ids: "ARRAY[gen_random_uuid()]" },
      /source reference/,
    ],
    [
      "a reference for another requirement",
      {
        proposed_state: "'partial'",
        source_reference_ids: `ARRAY['${interviewProposalFixture.proposed.sources[0]?.id}']::uuid[]`,
      },
      /source reference/,
    ],
    ["another item's requirement", { requirement_id: `'${requirements.postgres}'` }, /fkey/],
    ["approval without a reviewer", { review_status: "'approved'" }, /review_check/],
  ])("rejects a proposal with %s", async (_name, columns, message) => {
    await expect(insertProposal(columns as Record<string, string>)).rejects.toThrow(message);
  });

  it("rejects a reference to a document that does not exist", async () => {
    await expect(
      db.query(
        `INSERT INTO source_references
           (id, workspace_id, candidate_id, requirement_id, source_type, source_document_id, passage)
         VALUES (gen_random_uuid(), $1, $2, $3, 'resume', gen_random_uuid(), 'Invented')`,
        [workspace, candidate, requirements.typescript],
      ),
    ).rejects.toThrow(/source_references_source_document_id/);
  });

  it("rejects a resume without a candidate", async () => {
    await expect(
      db.query(
        `INSERT INTO source_documents
           (id, workspace_id, kind, file_name, mime_type, size_bytes, sha256, storage_path, updated_at)
         VALUES (gen_random_uuid(), $1, 'RESUME', 'a.txt', 'text/plain', 1, $2, 'orphan', now())`,
        [workspace, "b".repeat(64)],
      ),
    ).rejects.toThrow(/source_documents_owner_check/);
  });

  it("rejects a follow-up question without a note", async () => {
    await expect(
      db.query(
        `INSERT INTO interview_questions
           (id, workspace_id, session_id, requirement_id, kind, text, rationale, position)
         VALUES (gen_random_uuid(), $1, $2, $3, 'FOLLOW_UP', 'And then?', 'Test', 9)`,
        [workspace, session, requirements.kubernetes],
      ),
    ).rejects.toThrow(/interview_questions_trigger_check/);
  });

  it.each([
    ["evidence_revisions", "summary"],
    ["source_references", "passage"],
    ["interview_notes", "text"],
    ["audit_events", "summary"],
  ])("rejects edits to %s", async (table, column) => {
    await expect(db.query(`UPDATE ${table} SET ${column} = 'Rewritten'`)).rejects.toThrow(
      /append-only/,
    );
  });

  it("rejects deleting a source that evidence cites", async () => {
    await expect(db.query(`DELETE FROM source_documents`)).rejects.toThrow(/source_references/);
  });

  it("has row level security on every table", async () => {
    const { rows } = await db.query<{ relname: string }>(
      `SELECT relname FROM pg_class
       WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND NOT relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  // Last: it removes the shared rows.
  it("deletes everything about a candidate", async () => {
    await prisma.candidate.delete({ where: { id: candidate } });
    for (const table of [
      "source_documents",
      "source_references",
      "evidence_ledgers",
      "evidence_items",
      "evidence_revisions",
      "evidence_change_proposals",
      "interview_sessions",
      "interview_notes",
    ]) {
      const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
      expect([table, rows[0]?.n]).toEqual([table, 0]);
    }
  });
});
