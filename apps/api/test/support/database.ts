import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { EvidenceChangeProposal } from "@hireflow/shared";
import {
  candidateFixture,
  fixtureIds,
  interviewNoteFixture,
  interviewProposalFixture,
  interviewQuestionFixtures,
  interviewSessionFixture,
  jobFixture,
  newLedgerFixture,
  requirementFixtures,
  resumeDocumentFixture,
  resumeProposalFixtures,
  resumeText,
  workspaceFixture,
} from "@hireflow/shared/fixtures";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createPrismaClient } from "../../src/repositories/prisma.js";
import { testUsers } from "./users.js";

const migrations = new URL("../../prisma/migrations/", import.meta.url);

/** Applies every real migration, in order, to an empty in-process PostgreSQL. */
export async function startTestDatabase() {
  const db = await PGlite.create();
  // Like Supabase. Prisma sends times as UTC without saying so.
  await db.exec("SET TIME ZONE 'UTC'");
  const folders = readdirSync(migrations, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const folder of folders) {
    await db.exec(readFileSync(new URL(`${folder}/migration.sql`, migrations), "utf8"));
  }

  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  await server.start();
  const databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres`;
  // PGlite serves one connection at a time.
  const prisma = createPrismaClient(databaseUrl, { maxConnections: 1, nodeEnv: "test" });
  return {
    db,
    prisma,
    databaseUrl,
    stop: async () => {
      await prisma.$disconnect();
      await server.stop();
      await db.close();
    },
  };
}

/**
 * The audit action JOB_REQUIREMENTS_APPROVED is in the code, but its migration waits for both
 * developers to agree. This adds it to a throwaway test database only. Delete this function
 * together with its calls once the migration exists. Until then it also works with it.
 */
export const addPendingAuditAction = (db: PGlite) =>
  db.exec(
    `ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'JOB_REQUIREMENTS_APPROVED' AFTER 'JOB_ANALYZED'`,
  );

export type TestDatabase = Awaited<ReturnType<typeof startTestDatabase>>;

/** Maps the API shape to database columns. */
export const proposalRow = (proposal: EvidenceChangeProposal) => {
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

/** The shared fixture story, with every proposal still open. */
export async function seedFixtures(prisma: PrismaClient) {
  await prisma.workspace.createMany({
    data: [
      workspaceFixture,
      { id: fixtureIds.otherWorkspace, name: "Other", slug: "other-workspace" },
    ],
  });
  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: fixtureIds.workspace, userId: testUsers.recruiter.id },
      { workspaceId: fixtureIds.otherWorkspace, userId: testUsers.outsider.id },
    ],
  });
  await prisma.job.create({ data: jobFixture });
  await prisma.jobRequirement.createMany({ data: requirementFixtures });
  const { profile, ...candidate } = candidateFixture;
  await prisma.candidate.create({ data: { ...candidate, profile: profile ?? undefined } });
  await prisma.sourceDocument.create({
    data: {
      ...resumeDocumentFixture,
      storagePath: "synthetic/resume.txt",
      extractedText: resumeText,
    },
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
}
