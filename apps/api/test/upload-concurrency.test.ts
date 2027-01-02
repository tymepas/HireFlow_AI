import { buildPath, endpoints, type ResumeUploadResponse } from "@hireflow/shared";
import { fixtureIds } from "@hireflow/shared/fixtures";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AiProvider } from "../src/ai/provider.js";
import { MockProvider } from "../src/ai/mock.provider.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { claimAnalysis, completeAnalysis } from "../src/repositories/job.repository.js";
import { testApp, testBackend } from "./helpers.js";
import { seedFixtures, startTestDatabase, type TestDatabase } from "./support/database.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

/**
 * Uploads that overlap another change to the same job. The test database has one connection,
 * so these tests fix the order of the steps: something happens after the upload has read the
 * job, and before it saves. That two transactions wait for each other is up to PostgreSQL;
 * the last test checks that the upload asks for the lock, and when.
 */
let supabase: FakeSupabase;
let database: TestDatabase;

beforeAll(async () => {
  [supabase, database] = await Promise.all([startFakeSupabase([]), startTestDatabase()]);
}, 60_000);
beforeEach(async () => {
  supabase.files.clear();
  supabase.state.afterStore = undefined;
  await database.db.exec("TRUNCATE workspaces CASCADE");
  await seedFixtures(database.prisma);
});
afterAll(async () => {
  await Promise.all([supabase?.stop(), database?.stop()]);
});

const { workspace } = fixtureIds;
const RESUME = "Asha Example\nSkills\nRust and Quokka administration";
const auth = async () => {
  const { id, email } = testUsers.recruiter;
  return {
    Authorization: `Bearer ${await supabase.signToken({ sub: id, email })}`,
    "x-workspace-id": workspace,
  };
};
const appWith = (prisma = database.prisma, provider: AiProvider = new MockProvider()) =>
  testApp({ backend: testBackend(prisma, supabase.url, provider) }).app;
type App = ReturnType<typeof appWith>;

const upload = async (jobId: string, texts = [RESUME], app: App = appWith()) => {
  const pending = request(app)
    .post(buildPath(endpoints.uploadResumes, { jobId }))
    .set(await auth());
  texts.forEach((text, index) => pending.attach("files", Buffer.from(text), `resume-${index}.txt`));
  return pending;
};
const accepted = (res: request.Response) => {
  expect(res.status).toBe(201);
  return (res.body as ResumeUploadResponse).results.map((result) => {
    if (result.outcome !== "ACCEPTED") throw new Error(result.reason);
    return result.candidate.id;
  });
};
const requirementIds = async (jobId: string) =>
  (await database.prisma.jobRequirement.findMany({ where: { jobId }, orderBy: { position: "asc" } })).map(
    ({ id }) => id,
  );
const analyze = async (jobId: string, app: App = appWith()) =>
  request(app)
    .post(buildPath(endpoints.analyzeJob, { jobId }))
    .set(await auth())
    .send({ replaceUnapproved: true, requirementIds: await requirementIds(jobId) });
/** An unapproved job with two requirements. */
const analyzedJob = async () => {
  const { id } = await database.prisma.job.create({
    data: {
      workspaceId: workspace,
      title: "Zephyr Engineer",
      description: "Requirements\n- Rust\n- Hands-on Quokka administration",
      status: "DRAFT",
    },
  });
  expect((await analyze(id)).status).toBe(200);
  return id;
};
const statusOf = async (id: string) =>
  (await database.prisma.job.findUniqueOrThrow({ where: { id } })).status;
/** The requirement of each evidence item of a job, and of its first history entry. */
const evidenceOf = async (jobId: string) =>
  (
    await database.prisma.evidenceItem.findMany({
      where: { ledger: { jobId } },
      include: { revisions: true },
      orderBy: { requirement: { position: "asc" } },
    })
  ).map(({ requirementId, state, revision, revisions }) => {
    expect([state, revision, revisions.length]).toEqual(["missing", 1, 1]);
    return requirementId;
  });
/** Everything an upload saves, or could damage. */
const everything = async () => ({
  files: [...supabase.files.keys()].sort(),
  candidates: await database.prisma.candidate.findMany({ orderBy: { id: "asc" } }),
  documents: await database.prisma.sourceDocument.findMany({ orderBy: { id: "asc" } }),
  ledgers: await database.prisma.evidenceLedger.findMany({ orderBy: { id: "asc" } }),
  items: await database.prisma.evidenceItem.findMany({ orderBy: { id: "asc" } }),
  revisions: await database.prisma.evidenceRevision.findMany({ orderBy: { id: "asc" } }),
  proposals: await database.prisma.evidenceChangeProposal.findMany({ orderBy: { id: "asc" } }),
  sources: await database.prisma.sourceReference.findMany({ orderBy: { id: "asc" } }),
  events: await database.prisma.auditEvent.findMany({ orderBy: { id: "asc" } }),
});

/** Runs `change` once, after a new resume is stored and before it is saved. */
const beforeSave = (change: () => Promise<unknown>) => {
  supabase.state.afterStore = async () => {
    supabase.state.afterStore = undefined;
    await change();
  };
};
/** The same for a resume that is known already, which is not stored again. */
const afterCandidateIsFound = (change: () => Promise<unknown>) => {
  let isFirst = true;
  return database.prisma.$extends({
    query: {
      candidate: {
        findFirst: async ({ args, query }) => {
          const result = await query(args);
          if (isFirst) {
            isFirst = false;
            await change();
          }
          return result;
        },
      },
    },
  }) as unknown as PrismaClient;
};

describe("an upload that overlaps the replacement of the requirements", () => {
  it("uses the new requirements for a new candidate", async () => {
    const jobId = await analyzedJob();
    const old = await requirementIds(jobId);
    beforeSave(async () => expect((await analyze(jobId)).status).toBe(200));
    accepted(await upload(jobId));
    const current = await requirementIds(jobId);
    expect(current).toHaveLength(2);
    expect(current.some((id) => old.includes(id))).toBe(false);
    expect(await evidenceOf(jobId)).toEqual(current);
  });

  it("uses the new requirements for a candidate from another job", async () => {
    const [known] = accepted(await upload(fixtureIds.job));
    const jobId = await analyzedJob();
    const old = await requirementIds(jobId);
    const prisma = afterCandidateIsFound(async () => expect((await analyze(jobId)).status).toBe(200));
    expect(accepted(await upload(jobId, [RESUME], appWith(prisma)))).toEqual([known]);
    const current = await requirementIds(jobId);
    expect(current).not.toEqual(old);
    expect(await evidenceOf(jobId)).toEqual(current);
  });

  it("reads them again for every file", async () => {
    const jobId = await analyzedJob();
    // The first file gives the job evidence, so this can only be a new requirement.
    let isSecond = false;
    supabase.state.afterStore = async () => {
      if (isSecond) {
        await database.prisma.jobRequirement.create({
          data: {
            workspaceId: workspace, jobId, position: 2, label: "By hand", description: "By hand",
            category: "OTHER", importance: "REQUIRED", sourceExcerpt: "By hand",
          },
        });
      }
      isSecond = true;
    };
    const ids = accepted(await upload(jobId, [RESUME, "Bruno Sample\nRust"]));
    const counts = await Promise.all(
      ids.map((candidateId) => database.prisma.evidenceItem.count({ where: { candidateId } })),
    );
    expect(counts).toEqual([2, 3]);
  });
});

describe("an upload that overlaps the claim of another analysis", () => {
  it("is saved when the claim comes first, and the analysis then replaces nothing", async () => {
    const jobId = await analyzedJob();
    const before = await requirementIds(jobId);
    let claimed: Awaited<ReturnType<typeof claimAnalysis>> = null;
    beforeSave(async () => {
      claimed = await claimAnalysis(database.prisma, workspace, jobId, {
        replaceUnapproved: true,
        requirementIds: before,
      });
    });
    accepted(await upload(jobId));
    expect(claimed).not.toBeNull();
    expect(await statusOf(jobId)).toBe("ANALYZING");
    expect(await evidenceOf(jobId)).toEqual(before);

    const saved = await everything();
    const { claim } = claimed as unknown as NonNullable<Awaited<ReturnType<typeof claimAnalysis>>>;
    await expect(
      database.prisma.$transaction((tx) => completeAnalysis(tx, claim, [])),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await requirementIds(jobId)).toEqual(before);
    expect(await everything()).toEqual(saved);
  });

  it("is saved while the AI works, and that analysis ends with CONFLICT and a draft", async () => {
    const jobId = await analyzedJob();
    const before = await requirementIds(jobId);
    let saved: unknown;
    const mock = new MockProvider();
    const provider: AiProvider = {
      mode: "mock",
      generateStructured: async (input) => {
        accepted(await upload(jobId));
        saved = await everything();
        return mock.generateStructured(input);
      },
    };
    const res = await analyze(jobId, appWith(database.prisma, provider));
    expect([res.status, res.body.error?.code]).toEqual([409, "CONFLICT"]);
    expect(await statusOf(jobId)).toBe("DRAFT");
    expect(await requirementIds(jobId)).toEqual(before);
    expect(await evidenceOf(jobId)).toEqual(before);
    expect(await everything()).toEqual(saved);
  });

  it("keeps the claim from replacing requirements when the upload comes first", async () => {
    const jobId = await analyzedJob();
    accepted(await upload(jobId));
    const before = await requirementIds(jobId);
    const saved = await everything();
    await expect(
      claimAnalysis(database.prisma, workspace, jobId, { replaceUnapproved: true, requirementIds: before }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await statusOf(jobId)).toBe("DRAFT");
    expect(await requirementIds(jobId)).toEqual(before);
    expect(await everything()).toEqual(saved);
  });

  it("does not stop a first analysis, because there is no evidence yet", async () => {
    const { id: jobId } = await database.prisma.job.create({
      data: { workspaceId: workspace, title: "New", description: "Requirements\n- Rust", status: "DRAFT" },
    });
    beforeSave(async () => expect((await analyze(jobId)).status).toBe(200));
    accepted(await upload(jobId));
    expect(await evidenceOf(jobId)).toEqual(await requirementIds(jobId));
    expect(await requirementIds(jobId)).toHaveLength(1);
  });
});

it("keeps every source and evidence reference valid after a replacement", async () => {
  const jobId = await analyzedJob();
  const others = await database.prisma.evidenceItem.findMany({ orderBy: { id: "asc" } });
  expect((await analyze(jobId)).status).toBe(200);
  const [candidateId = ""] = accepted(await upload(jobId));
  const current = await requirementIds(jobId);
  expect(await evidenceOf(jobId)).toEqual(current);

  // As if a recruiter had approved the requirements. No endpoint does that yet.
  await database.prisma.job.update({ where: { id: jobId }, data: { status: "READY" } });
  const app = appWith();
  const post = async (path: string) => request(app).post(path).set(await auth());
  expect((await post(buildPath(endpoints.processCandidate, { candidateId }))).status).toBe(200);
  expect((await post(buildPath(endpoints.mapEvidence, { jobId, candidateId }))).status).toBe(200);

  const [document] = await database.prisma.sourceDocument.findMany({ where: { candidateId } });
  const sources = await database.prisma.sourceReference.findMany({ where: { candidateId } });
  const proposals = await database.prisma.evidenceChangeProposal.findMany({ where: { candidateId } });
  expect(proposals.length).toBeGreaterThan(0);
  expect(sources.length).toBeGreaterThan(0);
  for (const { requirementId } of [...sources, ...proposals]) expect(current).toContain(requirementId);
  for (const source of sources) {
    expect(source.sourceDocumentId).toBe(document?.id);
    expect(RESUME).toContain(source.passage);
  }
  const known = new Set(sources.map(({ id }) => id));
  for (const { sourceReferenceIds } of proposals) {
    expect(sourceReferenceIds.length).toBeGreaterThan(0);
    for (const id of sourceReferenceIds) expect(known.has(id)).toBe(true);
  }
  // The other job's evidence has nothing to do with any of this.
  expect(
    await database.prisma.evidenceItem.findMany({
      where: { ledger: { jobId: { not: jobId } } },
      orderBy: { id: "asc" },
    }),
  ).toEqual(others);
});

describe("a job that stops taking resumes", () => {
  const archive = (id: string) =>
    database.prisma.job.update({ where: { id }, data: { status: "ARCHIVED" } });
  const remove = (id: string) => database.prisma.job.delete({ where: { id } });

  it.each([
    ["archived", archive, 409, "CONFLICT"],
    ["deleted", remove, 404, "NOT_FOUND"],
  ] as const)("saves nothing when it is %s during the upload", async (_name, change, status, code) => {
    const jobId = await analyzedJob();
    const before = await everything();
    let wasStored = 0;
    beforeSave(async () => {
      wasStored = supabase.files.size;
      await change(jobId);
    });
    const res = await upload(jobId);
    expect([res.status, res.body.error?.code]).toEqual([status, code]);
    // Everything that other jobs have is still there as well.
    expect(wasStored).toBe(1);
    expect(await everything()).toEqual(before);
  });

  it("adds no ledger for a candidate from another job either", async () => {
    accepted(await upload(fixtureIds.job));
    const jobId = await analyzedJob();
    const before = await everything();
    const prisma = afterCandidateIsFound(() => archive(jobId));
    expect((await upload(jobId, [RESUME], appWith(prisma))).status).toBe(409);
    expect(await everything()).toEqual(before);
  });

  it("keeps the files that were saved before that, each as a whole", async () => {
    const jobId = await analyzedJob();
    let stored = 0;
    supabase.state.afterStore = async () => {
      stored += 1;
      if (stored === 2) await archive(jobId);
    };
    expect((await upload(jobId, [RESUME, "Bruno Sample\nRust"])).status).toBe(409);
    expect(stored).toBe(2);
    expect(supabase.files.size).toBe(1);
    expect(await database.prisma.evidenceLedger.count({ where: { jobId } })).toBe(1);
    expect(await evidenceOf(jobId)).toEqual(await requirementIds(jobId));
  });

  it("refuses an archived job before any file is read", async () => {
    const jobId = await analyzedJob();
    await archive(jobId);
    const before = await everything();
    expect((await upload(jobId)).status).toBe(409);
    expect(await everything()).toEqual(before);
  });
});

it("locks the job, then reads its requirements, then refers to them, in one transaction", async () => {
  const jobId = await analyzedJob();
  const steps: string[] = [];
  const prisma = database.prisma.$extends({
    query: {
      $queryRaw: async ({ args, query }) => {
        if (/FROM jobs/.test(args.sql)) {
          const rows = await query(args);
          steps.push(/FOR SHARE\s*$/.test(args.sql) ? "lock" : "no lock");
          return rows;
        }
        return query(args);
      },
      job: {
        findFirst: async ({ args, query }) => {
          steps.push("read");
          return query(args);
        },
      },
      evidenceItem: {
        createMany: async ({ args, query }) => {
          steps.push("refer");
          return query(args);
        },
      },
    },
  }) as unknown as PrismaClient;
  accepted(await upload(jobId, [RESUME], appWith(prisma)));
  // The first read only refuses early.
  expect(steps).toEqual(["read", "lock", "read", "refer"]);
});
