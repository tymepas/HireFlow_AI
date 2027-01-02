import {
  ApproveProposalResponseSchema,
  buildPath,
  endpoints,
  EvidenceChangeProposalSchema,
} from "@hireflow/shared";
import {
  fixtureIds,
  interviewProposalFixture,
  ledgerAfterInterviewFixture,
  resumeProposalFixtures,
} from "@hireflow/shared/fixtures";
import request from "supertest";
import { afterAll, beforeEach, beforeAll, describe, expect, it } from "vitest";
import { createTokenVerifier } from "../src/services/token-verifier.js";
import { testApp } from "./helpers.js";
import {
  proposalRow,
  seedFixtures,
  startTestDatabase,
  type TestDatabase,
} from "./support/database.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

/** Reviews over HTTP, from the access token to the database rows. */
let supabase: FakeSupabase;
let database: TestDatabase;
let app: ReturnType<typeof testApp>["app"];

beforeAll(async () => {
  [supabase, database] = await Promise.all([
    startFakeSupabase(Object.values(testUsers)),
    startTestDatabase(),
  ]);
  ({ app } = testApp({
    backend: { prisma: database.prisma, verifyToken: createTokenVerifier(supabase.url) },
  }));
}, 60_000);

beforeEach(async () => {
  await database.db.exec("TRUNCATE workspaces CASCADE");
  await seedFixtures(database.prisma);
});

afterAll(async () => {
  await Promise.all([supabase?.stop(), database?.stop()]);
});

type User = { id: string; email: string };
const headers = async (user: User, workspaceId: string = fixtureIds.workspace) => ({
  Authorization: `Bearer ${await supabase.signToken({ sub: user.id, email: user.email })}`,
  "x-workspace-id": workspaceId,
});
const review = async (
  action: "approve" | "reject",
  proposalId: string,
  { user = testUsers.recruiter as User, workspaceId = undefined as string | undefined, body = {} } = {},
) =>
  request(app)
    .post(
      buildPath(
        action === "approve" ? endpoints.approveEvidenceProposal : endpoints.rejectEvidenceProposal,
        { proposalId },
      ),
    )
    .set(await headers(user, workspaceId))
    .send(body);
const list = async (query: Record<string, string> = {}) =>
  request(app)
    .get(buildPath(endpoints.listEvidenceProposals))
    .query(query)
    .set(await headers(testUsers.recruiter));

/** Everything a review may change. */
const snapshot = async () => ({
  ledger: (
    await database.prisma.evidenceLedger.findUniqueOrThrow({ where: { id: fixtureIds.ledger } })
  ).version,
  items: await database.prisma.evidenceItem.findMany({ orderBy: { id: "asc" } }),
  revisions: await database.prisma.evidenceRevision.count(),
  audit: await database.prisma.auditEvent.count(),
});
const { kubernetes } = fixtureIds.proposals;

describe("approving", () => {
  it("updates the evidence and records the signed-in reviewer", async () => {
    const res = await review("approve", kubernetes, { body: { explanation: "Checked the note" } });
    expect(res.status).toBe(200);
    const { proposal, item, ledgerVersion } = ApproveProposalResponseSchema.parse(res.body);
    expect(proposal).toMatchObject({
      reviewStatus: "approved",
      reviewerId: testUsers.recruiter.id,
      reviewerExplanation: "Checked the note",
    });
    expect(item).toMatchObject({ revision: 2, ...interviewProposalFixture.proposed });
    expect(ledgerVersion).toBe(2);

    const audit = await database.prisma.auditEvent.findFirstOrThrow();
    expect(audit).toMatchObject({
      action: "EVIDENCE_PROPOSAL_APPROVED",
      actorId: testUsers.recruiter.id,
      requestId: res.headers["x-request-id"],
    });
  });

  it("can approve every proposal in turn and reach the fixture ledger", async () => {
    for (const { id } of [...resumeProposalFixtures, interviewProposalFixture]) {
      expect((await review("approve", id)).status).toBe(200);
    }
    const { ledger, items } = await snapshot();
    expect(ledger).toBe(ledgerAfterInterviewFixture.version);
    expect(items.map((item) => item.state).sort()).toEqual(
      ledgerAfterInterviewFixture.items.map((item) => item.state).sort(),
    );
  });

  it("refuses a second review and leaves everything as it was", async () => {
    await review("approve", kubernetes);
    const before = await snapshot();
    for (const action of ["approve", "reject"] as const) {
      const res = await review(action, kubernetes);
      expect([res.status, res.body.error.code]).toEqual([409, "PROPOSAL_ALREADY_REVIEWED"]);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("lets only one of two simultaneous approvals succeed", async () => {
    const results = await Promise.all([review("approve", kubernetes), review("approve", kubernetes)]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect((await snapshot()).ledger).toBe(2);
  });

  it("refuses a stale proposal, which can still be rejected", async () => {
    const { id } = await database.prisma.evidenceChangeProposal.create({
      data: { ...proposalRow(interviewProposalFixture), id: undefined },
    });
    await review("approve", kubernetes);
    const before = await snapshot();

    const stale = await review("approve", id);
    expect([stale.status, stale.body.error.code]).toEqual([409, "PROPOSAL_STALE"]);
    expect(await snapshot()).toEqual(before);
    expect((await review("reject", id)).status).toBe(200);
  });
});

describe("rejecting", () => {
  it("keeps the evidence and records the reviewer", async () => {
    const before = await snapshot();
    const res = await review("reject", kubernetes, { body: { explanation: "Not enough detail" } });
    expect(res.status).toBe(200);
    expect(EvidenceChangeProposalSchema.parse(res.body)).toMatchObject({
      reviewStatus: "rejected",
      reviewerId: testUsers.recruiter.id,
      reviewerExplanation: "Not enough detail",
    });
    expect(await snapshot()).toEqual({ ...before, audit: before.audit + 1 });
  });
});

describe("unauthorized reviews", () => {
  it.each(["approve", "reject"] as const)("cannot %s without signing in", async (action) => {
    const before = await snapshot();
    const res = await request(app)
      .post(`/api/v1/evidence-proposals/${kubernetes}/${action}`)
      .set("x-workspace-id", fixtureIds.workspace)
      .send({});
    expect(res.status).toBe(401);
    expect(await snapshot()).toEqual(before);
  });

  it.each(["approve", "reject"] as const)(
    "cannot %s in a workspace the user does not belong to",
    async (action) => {
      const before = await snapshot();
      const res = await review(action, kubernetes, { user: testUsers.outsider });
      expect([res.status, res.body.error.code]).toEqual([403, "FORBIDDEN"]);
      expect(await snapshot()).toEqual(before);
    },
  );

  it("cannot reach another workspace's proposal through their own workspace", async () => {
    const before = await snapshot();
    const options = { user: testUsers.outsider, workspaceId: fixtureIds.otherWorkspace };
    for (const action of ["approve", "reject"] as const) {
      expect((await review(action, kubernetes, options)).status).toBe(404);
    }
    const read = await request(app)
      .get(buildPath(endpoints.getEvidenceProposal, { proposalId: kubernetes }))
      .set(await headers(testUsers.outsider, fixtureIds.otherWorkspace));
    expect(read.status).toBe(404);
    expect(await snapshot()).toEqual(before);
  });

  it("cannot name a different reviewer", async () => {
    const before = await snapshot();
    const res = await review("approve", kubernetes, { body: { reviewerId: testUsers.outsider.id } });
    expect([res.status, res.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    expect(await snapshot()).toEqual(before);
  });
});

describe("reading proposals", () => {
  it("returns proposals with their source passages", async () => {
    const res = await request(app)
      .get(buildPath(endpoints.getEvidenceProposal, { proposalId: kubernetes }))
      .set(await headers(testUsers.recruiter));
    expect(EvidenceChangeProposalSchema.parse(res.body)).toEqual(interviewProposalFixture);
  });

  it("pages through all of them without gaps or repeats", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await list({ limit: "2", ...(cursor ? { cursor } : {}) });
      expect(endpoints.listEvidenceProposals.response.safeParse(res.body).success).toBe(true);
      seen.push(...res.body.items.map((item: { id: string }) => item.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen[0]).toBe(kubernetes);
    expect([...seen].sort()).toEqual(
      [...resumeProposalFixtures, interviewProposalFixture].map(({ id }) => id).sort(),
    );
  });

  it("filters by review status, candidate and job", async () => {
    await review("approve", kubernetes);
    const count = async (query: Record<string, string>) => (await list(query)).body.items.length;
    expect(await count({ reviewStatus: "proposed" })).toBe(4);
    expect(await count({ reviewStatus: "approved", jobId: fixtureIds.job })).toBe(1);
    expect(await count({ candidateId: fixtureIds.candidate })).toBe(5);
    expect(await count({ jobId: fixtureIds.otherWorkspace })).toBe(0);
  });

  it("does not skip a proposal when the cursor proposal is approved between pages", async () => {
    const page1 = await list({ limit: "2", reviewStatus: "proposed" });
    expect(page1.body.items).toHaveLength(2);
    const cursor = page1.body.nextCursor;

    await review("approve", cursor);

    const page2 = await list({ limit: "2", cursor, reviewStatus: "proposed" });
    const page3Cursor = page2.body.nextCursor;
    const page3 = page3Cursor
      ? await list({ limit: "2", cursor: page3Cursor, reviewStatus: "proposed" })
      : { body: { items: [] } };

    const allIds = [
      ...page1.body.items.map((p: { id: string }) => p.id),
      ...page2.body.items.map((p: { id: string }) => p.id),
      ...page3.body.items.map((p: { id: string }) => p.id),
    ];
    expect(new Set(allIds).size).toBe(allIds.length);
    const proposedIds = [...resumeProposalFixtures, interviewProposalFixture]
      .filter(({ id }) => id !== cursor)
      .map(({ id }) => id);
    expect(allIds.sort()).toEqual(expect.arrayContaining(proposedIds.sort()));
  });

  it("does not skip a proposal when the cursor proposal is rejected between pages", async () => {
    const page1 = await list({ limit: "2", reviewStatus: "proposed" });
    const cursor = page1.body.nextCursor as string;
    expect(cursor).toBeTruthy();

    await review("reject", cursor);

    const page2 = await list({ limit: "2", cursor, reviewStatus: "proposed" });
    const remaining = [
      ...page1.body.items.map((p: { id: string }) => p.id),
      ...page2.body.items.map((p: { id: string }) => p.id),
    ];
    expect(new Set(remaining).size).toBe(remaining.length);
  });

  it("handles identical proposedAt timestamps without duplicates", async () => {
    // All fixture resume proposals share T0 ("2027-01-02T09:00:00.000Z"), so
    // they already have identical proposedAt values. The tie-break is on id.
    const sameTimestamp = resumeProposalFixtures;
    expect(new Set(sameTimestamp.map((p) => p.proposedAt)).size).toBe(1);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await list({ limit: "1", ...(cursor ? { cursor } : {}) });
      seen.push(...res.body.items.map((item: { id: string }) => item.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    // 4 resume proposals at T0, plus 1 interview proposal at T1
    expect(seen).toHaveLength(5);
  });

  it("returns an empty page for an unknown cursor", async () => {
    const res = await list({ limit: "2", cursor: "00000000-0000-4000-8000-000000000099" });
    expect(res.body.items).toEqual([]);
    expect(res.body.nextCursor).toBeNull();
  });

  it("returns an empty page for a cross-workspace cursor", async () => {
    const outsiderHeaders = await headers(testUsers.outsider, fixtureIds.otherWorkspace);
    const res = await request(app)
      .get(buildPath(endpoints.listEvidenceProposals))
      .query({ limit: "2", cursor: kubernetes })
      .set(outsiderHeaders);
    expect(res.body.items).toEqual([]);
  });
});
