import {
  buildPath,
  endpoints,
  type JobStatus,
  type MapEvidenceResponse,
  type ResumeUploadResponse,
} from "@hireflow/shared";
import { fixtureIds } from "@hireflow/shared/fixtures";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AiProvider } from "../src/ai/provider.js";
import { MockProvider } from "../src/ai/mock.provider.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { claimAnalysis } from "../src/repositories/job.repository.js";
import { testApp, testBackend } from "./helpers.js";
import { addPendingAuditAction, seedFixtures, startTestDatabase, type TestDatabase } from "./support/database.js";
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
  await addPendingAuditAction(database.db);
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
const auth = async (workspaceId: string = workspace) => {
  const { id, email } = testUsers.recruiter;
  return {
    Authorization: `Bearer ${await supabase.signToken({ sub: id, email })}`,
    "x-workspace-id": workspaceId,
  };
};
const appWith = (prisma = database.prisma, provider: AiProvider = new MockProvider()) =>
  testApp({ backend: testBackend(prisma, supabase.url, provider) }).app;
type App = ReturnType<typeof appWith>;

const upload = async (
  jobId: string,
  texts = [RESUME],
  app: App = appWith(),
  workspaceId: string = workspace,
) => {
  const pending = request(app)
    .post(buildPath(endpoints.uploadResumes, { jobId }))
    .set(await auth(workspaceId));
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
/** ACCEPTED, or the reason of a rejection, for every file. Sorted, because any request can be first. */
const outcomes = (responses: request.Response[]) =>
  responses
    .flatMap((res) => {
      expect(res.status).toBe(201);
      return (res.body as ResumeUploadResponse).results;
    })
    .map((result) => (result.outcome === "REJECTED" ? result.reason : result.outcome))
    .sort();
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
const approve = async (jobId: string) => {
  const rows = await database.prisma.jobRequirement.findMany({ where: { jobId } });
  return request(appWith())
    .post(buildPath(endpoints.approveRequirements, { jobId }))
    .set(await auth())
    .send({ requirements: rows.map(({ id, updatedAt }) => ({ id, updatedAt: updatedAt.toISOString() })) });
};
/** The same job once a recruiter has approved it, which is when it takes resumes. */
const approvedJob = async () => {
  const id = await analyzedJob();
  expect((await approve(id)).status).toBe(200);
  return id;
};
const setStatus = (id: string, status: JobStatus) =>
  database.prisma.job.update({ where: { id }, data: { status } });
/** A draft with a resume, from when drafts still took them. */
const earlierDraft = async () => {
  const id = await approvedJob();
  accepted(await upload(id));
  await setStatus(id, "DRAFT");
  return id;
};
const NOT_READY = ["DRAFT", "ANALYZING", "FAILED", "ARCHIVED"] as const;
const expectError = (res: request.Response, status: number, code: string) =>
  expect([res.status, res.body.error?.code]).toEqual([status, code]);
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

describe("a job that takes no resumes", () => {
  const removeRequirements = (jobId: string) => database.prisma.jobRequirement.deleteMany({ where: { jobId } });
  const remove = (id: string) => database.prisma.job.delete({ where: { id } });
  const CHANGES = [
    ...NOT_READY.map((status) => [`becomes ${status}`, (id: string) => setStatus(id, status), 409, "CONFLICT"] as const),
    ["loses its requirements", removeRequirements, 409, "CONFLICT"],
    ["is deleted", remove, 404, "NOT_FOUND"],
  ] as const;

  it.each(NOT_READY)("refuses every file before storing any when it is %s", async (status) => {
    const [known] = accepted(await upload(fixtureIds.job));
    expect(known).toBeDefined();
    const jobId = await approvedJob();
    await setStatus(jobId, status);
    const before = await everything();
    let wasStored = false;
    supabase.state.afterStore = async () => void (wasStored = true);
    // One file is a known candidate's, for whom only a ledger would be new.
    expectError(await upload(jobId, [RESUME, "Bruno Sample\nRust"]), 409, "CONFLICT");
    expect(wasStored).toBe(false);
    expect(await everything()).toEqual(before);
  });

  it("refuses a READY job without requirements", async () => {
    const jobId = await approvedJob();
    await removeRequirements(jobId);
    const before = await everything();
    expectError(await upload(jobId), 409, "CONFLICT");
    expect(await everything()).toEqual(before);
  });

  it.each(CHANGES)("saves nothing when it %s during the upload", async (_name, change, status, code) => {
    const jobId = await approvedJob();
    const before = await everything();
    let wasStored = 0;
    beforeSave(async () => {
      wasStored = supabase.files.size;
      await change(jobId);
    });
    expectError(await upload(jobId), status, code);
    // The file had been stored by then, and is removed again.
    expect(wasStored).toBe(1);
    expect(await everything()).toEqual(before);
  });

  it.each(CHANGES)("adds no ledger for a known candidate when it %s just before", async (_name, change, status, code) => {
    accepted(await upload(fixtureIds.job));
    const jobId = await approvedJob();
    const before = await everything();
    const prisma = afterCandidateIsFound(() => change(jobId));
    expectError(await upload(jobId, [RESUME], appWith(prisma)), status, code);
    expect(await everything()).toEqual(before);
  });

  it("keeps the files that were saved before that, each as a whole", async () => {
    const jobId = await approvedJob();
    let stored = 0;
    supabase.state.afterStore = async () => {
      stored += 1;
      if (stored === 2) await setStatus(jobId, "ARCHIVED");
    };
    expect((await upload(jobId, [RESUME, "Bruno Sample\nRust"])).status).toBe(409);
    expect(stored).toBe(2);
    expect(supabase.files.size).toBe(1);
    expect(await database.prisma.evidenceLedger.count({ where: { jobId } })).toBe(1);
    expect(await evidenceOf(jobId)).toEqual(await requirementIds(jobId));
  });

  it("gets no ledger from evidence mapping or an interview either", async () => {
    const [candidateId = ""] = accepted(await upload(fixtureIds.job));
    const post = async (app: App, path: string, body: object = {}) =>
      request(app).post(path).set(await auth()).send(body);
    expect((await post(appWith(), buildPath(endpoints.processCandidate, { candidateId }))).status).toBe(200);
    const jobId = await approvedJob();
    /** The job is archived after the request has read it, and before it writes. */
    const archivedMeanwhile = () => {
      let isFirst = true;
      return appWith(
        database.prisma.$extends({
          query: {
            job: {
              findFirst: async ({ args, query }) => {
                const result = await query(args);
                if (isFirst) {
                  isFirst = false;
                  await setStatus(jobId, "ARCHIVED");
                }
                return result;
              },
            },
          },
        }) as unknown as PrismaClient,
      );
    };
    const map = buildPath(endpoints.mapEvidence, { jobId, candidateId });
    expectError(await post(archivedMeanwhile(), map), 409, "CONFLICT");
    expect(await database.prisma.evidenceLedger.count({ where: { jobId } })).toBe(0);

    await setStatus(jobId, "READY");
    accepted(await upload(jobId));
    const interview = { jobId, candidateId, title: "Call" };
    expectError(await post(archivedMeanwhile(), buildPath(endpoints.createInterview), interview), 409, "CONFLICT");
    expect(await database.prisma.interviewSession.count({ where: { ledger: { jobId } } })).toBe(0);
  });
});

describe("an upload to a READY job", () => {
  it("is refused before the approval and saved after it", async () => {
    const jobId = await analyzedJob();
    expectError(await upload(jobId), 409, "CONFLICT");
    expect((await approve(jobId)).status).toBe(200);
    accepted(await upload(jobId));
    expect(await evidenceOf(jobId)).toEqual(await requirementIds(jobId));
  });

  it("uses the requirements that the job has when each file is saved", async () => {
    const jobId = await approvedJob();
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

  it("saves simultaneous uploads of different resumes, each with a whole ledger", async () => {
    const jobId = await approvedJob();
    const app = appWith();
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, index) => upload(jobId, [`Person ${index}\nRust`], app)),
    );
    expect(new Set(responses.flatMap(accepted)).size).toBe(5);
    const ledgers = await database.prisma.evidenceLedger.findMany({ where: { jobId }, include: { items: true } });
    expect(ledgers.map(({ items }) => items.length)).toEqual([2, 2, 2, 2, 2]);
  });

  it("saves the same resume once when it is uploaded several times at once", async () => {
    const jobId = await approvedJob();
    const app = appWith();
    const files = supabase.files.size;
    const responses = await Promise.all(Array.from({ length: 4 }, () => upload(jobId, [RESUME], app)));
    const outcomes = responses.flatMap(({ body }) =>
      (body as ResumeUploadResponse).results.map((result) => (result.outcome === "REJECTED" ? result.reason : result.outcome)),
    );
    expect(outcomes.sort()).toEqual(["ACCEPTED", "DUPLICATE", "DUPLICATE", "DUPLICATE"]);
    expect(await database.prisma.evidenceLedger.count({ where: { jobId } })).toBe(1);
    expect(supabase.files.size).toBe(files + 1);
  });
});

describe("a draft with a resume from before drafts stopped taking them", () => {
  it("keeps its evidence when the analysis is repeated, which replaces nothing", async () => {
    const jobId = await earlierDraft();
    const before = await requirementIds(jobId);
    const saved = await everything();
    await expect(
      claimAnalysis(database.prisma, workspace, jobId, { replaceUnapproved: true, requirementIds: before }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await statusOf(jobId)).toBe("DRAFT");
    expect(await requirementIds(jobId)).toEqual(before);
    expect(await everything()).toEqual(saved);
  });

  it("takes no more resumes, keeps the one it has, and continues once it is approved", async () => {
    const jobId = await earlierDraft();
    const saved = await everything();
    expectError(await upload(jobId, ["Bruno Sample\nRust"]), 409, "CONFLICT");
    expect(await everything()).toEqual(saved);

    expect((await approve(jobId)).status).toBe(200);
    const { events: _events, ...after } = await everything();
    expect(saved).toMatchObject(after);
    const [{ candidateId } = { candidateId: "" }] = await database.prisma.evidenceLedger.findMany({ where: { jobId } });
    const post = async (path: string) => request(appWith()).post(path).set(await auth());
    expect((await post(buildPath(endpoints.processCandidate, { candidateId }))).status).toBe(200);
    const mapped = await post(buildPath(endpoints.mapEvidence, { jobId, candidateId }));
    expect(mapped.status).toBe(200);
    expect(mapped.body.proposals.length).toBeGreaterThan(0);
  });
});

it("refuses an upload while the AI works, and that analysis then succeeds", async () => {
  const jobId = await analyzedJob();
  const mock = new MockProvider();
  const provider: AiProvider = {
    mode: "mock",
    generateStructured: async (input) => {
      expectError(await upload(jobId), 409, "CONFLICT");
      return mock.generateStructured(input);
    },
  };
  expect((await analyze(jobId, appWith(database.prisma, provider))).status).toBe(200);
  expect(await statusOf(jobId)).toBe("DRAFT");
});

it("keeps every source and evidence reference valid after a replacement", async () => {
  const jobId = await analyzedJob();
  const others = await database.prisma.evidenceItem.findMany({ orderBy: { id: "asc" } });
  expect((await analyze(jobId)).status).toBe(200);
  expect((await approve(jobId)).status).toBe(200);
  const [candidateId = ""] = accepted(await upload(jobId));
  const current = await requirementIds(jobId);
  expect(await evidenceOf(jobId)).toEqual(current);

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

describe("uploads of one known resume to another job at the same time", () => {
  /**
   * Holds back each of the first `count` uploads after it has read the candidate, until all of
   * them have. None of them has seen a ledger then, so only the lock can tell them apart.
   */
  const afterAllHaveRead = (count: number) => {
    let waiting = 0;
    let release = () => {};
    const everyone = new Promise<void>((resolve) => (release = resolve));
    return database.prisma.$extends({
      query: {
        candidate: {
          findFirst: async ({ args, query }) => {
            const result = await query(args);
            waiting += 1;
            if (waiting === count) release();
            await everyone;
            return result;
          },
        },
      },
    }) as unknown as PrismaClient;
  };
  const ledgersOf = (jobId: string) => database.prisma.evidenceLedger.findMany({ where: { jobId } });
  const createdEvents = (ledgerIds: string[]) =>
    database.prisma.auditEvent.findMany({
      where: { action: "LEDGER_CREATED", entityId: { in: ledgerIds } },
    });

  it.each([2, 5])("creates and records one ledger for %i requests", async (count) => {
    const [candidateId] = accepted(await upload(fixtureIds.job));
    const jobId = await approvedJob();
    const before = await everything();
    const app = appWith(afterAllHaveRead(count));
    const responses = await Promise.all(
      Array.from({ length: count }, () => upload(jobId, [RESUME], app)),
    );

    expect(outcomes(responses)).toEqual([
      "ACCEPTED",
      ...Array.from({ length: count - 1 }, () => "DUPLICATE"),
    ]);
    const ledgers = await ledgersOf(jobId);
    expect(ledgers).toMatchObject([{ candidateId, version: 1 }]);
    expect(await createdEvents(ledgers.map(({ id }) => id))).toHaveLength(1);
    expect(await evidenceOf(jobId)).toEqual(await requirementIds(jobId));
    // No other event, candidate, document or file either.
    const after = await everything();
    expect(after.events).toHaveLength(before.events.length + 1);
    expect(after.candidates).toEqual(before.candidates);
    expect(after.documents).toEqual(before.documents);
    expect(after.files).toEqual(before.files);
  });

  it("creates one ledger when the requests write the job's UUID in different casing", async () => {
    accepted(await upload(fixtureIds.job));
    const id = "abcdef01-abcd-4abc-8abc-abcdefabcdef";
    await database.prisma.job.create({
      data: { id, workspaceId: workspace, title: "Lettered", description: "Rust", status: "READY" },
    });
    await database.prisma.jobRequirement.create({
      data: {
        workspaceId: workspace, jobId: id, position: 0, label: "Rust", description: "Rust",
        category: "OTHER", importance: "REQUIRED", sourceExcerpt: "Rust",
      },
    });
    const app = appWith(afterAllHaveRead(2));
    const responses = await Promise.all([
      upload(id, [RESUME], app),
      upload(id.toUpperCase(), [RESUME], app),
    ]);
    expect(outcomes(responses)).toEqual(["ACCEPTED", "DUPLICATE"]);
    const ledgers = await ledgersOf(id);
    expect(ledgers).toHaveLength(1);
    expect(await createdEvents(ledgers.map((ledger) => ledger.id))).toHaveLength(1);
  });

  it("leaves a ledger alone that was created and reviewed in the meantime", async () => {
    accepted(await upload(fixtureIds.job));
    const jobId = await approvedJob();
    let saved: unknown;
    const prisma = afterCandidateIsFound(async () => {
      const [candidateId = ""] = accepted(await upload(jobId));
      const post = async (path: string) => {
        const res = await request(appWith()).post(path).set(await auth()).send({});
        expect(res.status).toBe(200);
        return res.body;
      };
      await post(buildPath(endpoints.processCandidate, { candidateId }));
      const { proposals } = (await post(
        buildPath(endpoints.mapEvidence, { jobId, candidateId }),
      )) as MapEvidenceResponse;
      const proposalId = proposals[0]?.id ?? "";
      await post(buildPath(endpoints.approveEvidenceProposal, { proposalId }));
      expect(await ledgersOf(jobId)).toMatchObject([{ version: 2 }]);
      saved = await everything();
    });
    expect(outcomes([await upload(jobId, [RESUME], appWith(prisma))])).toEqual(["DUPLICATE"]);
    expect(saved).toBeDefined();
    expect(await everything()).toEqual(saved);
  });
});

describe("first uploads of one resume at the same time", () => {
  // The fixture IDs hold only digits, so they look the same in any casing.
  const lettered = "abcdef01-abcd-4abc-8abc-abcdefabcdef";
  const mixed = "AbCdEf01-aBcD-4AbC-8aBc-ABCDEFabcdef";

  /**
   * Makes `count` uploads overlap as far as they can. All of them find no candidate and store
   * their file. Then each one that looks for the candidate again, which it does under the lock,
   * waits for the others to look too. With a shared lock they cannot, so the wait has a limit.
   *
   * The test database has one connection, which keeps the transactions apart even without a
   * lock. `locks` therefore collects the keys: only equal ones exclude each other.
   */
  const overlapping = (count: number) => {
    const locks: unknown[] = [];
    const gate = () => {
      let arrived = 0;
      let open = () => {};
      const opened = new Promise<void>((resolve) => (open = resolve));
      return {
        isOpen: () => arrived >= count,
        arrive: () => {
          arrived += 1;
          if (arrived >= count) open();
          return opened;
        },
      };
    };
    const stored = gate();
    const looked = gate();
    supabase.state.afterStore = stored.arrive;
    const prisma = database.prisma.$extends({
      query: {
        $executeRaw: ({ args, query }) => {
          locks.push(...args.values.filter((value) => String(value).startsWith("resume:")));
          return query(args);
        },
        sourceDocument: {
          findFirst: async ({ args, query }) => {
            const isLocked = stored.isOpen();
            const result = await query(args);
            if (isLocked) {
              await Promise.race([looked.arrive(), new Promise((resolve) => setTimeout(resolve, 300))]);
            }
            return result;
          },
        },
      },
    }) as unknown as PrismaClient;
    return { locks, app: appWith(prisma) };
  };

  it.each([
    ["the same casing", [lettered, lettered]],
    ["different casing", [lettered, lettered.toUpperCase(), mixed]],
  ])("create one candidate when they write the workspace's UUID in %s", async (_name, spellings) => {
    const { prisma } = database;
    await prisma.workspace.create({ data: { id: lettered, name: "Lettered", slug: "lettered" } });
    await prisma.workspaceMember.create({
      data: { workspaceId: lettered, userId: testUsers.recruiter.id },
    });
    const { id: jobId } = await prisma.job.create({
      data: { workspaceId: lettered, title: "Lettered", description: "Rust", status: "READY" },
    });
    await prisma.jobRequirement.create({
      data: {
        workspaceId: lettered, jobId, position: 0, label: "Rust", description: "Rust",
        category: "OTHER", importance: "REQUIRED", sourceExcerpt: "Rust",
      },
    });

    const { locks, app } = overlapping(spellings.length);
    const responses = await Promise.all(
      spellings.map((spelling) => upload(jobId, [RESUME], app, spelling)),
    );

    expect(outcomes(responses)).toEqual(["ACCEPTED", ...spellings.slice(1).map(() => "DUPLICATE")]);
    const where = { workspaceId: lettered };
    const candidates = await prisma.candidate.findMany({ where });
    expect(candidates).toHaveLength(1);
    const documents = await prisma.sourceDocument.findMany({ where });
    expect(documents).toMatchObject([{ candidateId: candidates[0]?.id }]);
    expect(await prisma.evidenceLedger.findMany({ where })).toMatchObject([
      { jobId, candidateId: candidates[0]?.id },
    ]);
    const events = await prisma.auditEvent.findMany({ where });
    expect(events.map(({ action }) => action).sort()).toEqual([
      "CANDIDATE_CREATED",
      "DOCUMENT_UPLOADED",
      "LEDGER_CREATED",
    ]);
    // The files of the others were removed, and the path does not depend on the casing.
    expect([...supabase.files.keys()]).toEqual([
      `${lettered}/${candidates[0]?.id}/${documents[0]?.id}`,
    ]);
    expect(locks).toHaveLength(spellings.length);
    expect(new Set(locks).size).toBe(1);
  });
});

it("locks the job, then reads its requirements, then refers to them, in one transaction", async () => {
  const jobId = await approvedJob();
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
