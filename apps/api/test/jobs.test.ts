import { randomUUID } from "node:crypto";
import { buildPath, endpoints, JobSchema } from "@hireflow/shared";
import { fixtureIds } from "@hireflow/shared/fixtures";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { testApp, testBackend } from "./helpers.js";
import { seedFixtures, startTestDatabase, type TestDatabase } from "./support/database.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

/** Creating jobs over HTTP, from the access token to the database rows. */
let supabase: FakeSupabase;
let database: TestDatabase;
let app: ReturnType<typeof testApp>["app"];
let logs: string[];

beforeAll(async () => {
  [supabase, database] = await Promise.all([
    startFakeSupabase(Object.values(testUsers)),
    startTestDatabase(),
  ]);
  ({ app, logs } = testApp({ backend: testBackend(database.prisma, supabase.url) }));
}, 60_000);

beforeEach(async () => {
  logs.length = 0;
  await database.db.exec("TRUNCATE workspaces CASCADE");
  await seedFixtures(database.prisma);
});

afterAll(async () => {
  await Promise.all([supabase?.stop(), database?.stop()]);
});

const { workspace, otherWorkspace } = fixtureIds;
const valid = {
  title: "Platform Engineer Zephyr",
  department: "Infrastructure",
  location: "Pune",
  description: "Run the Quokka clusters.\nWrite runbooks.",
};

type User = { id: string; email: string };
const headers = async (user: User = testUsers.recruiter, workspaceId: string = workspace) => ({
  Authorization: `Bearer ${await supabase.signToken({ sub: user.id, email: user.email })}`,
  "x-workspace-id": workspaceId,
});
const create = async (body: object, auth?: Record<string, string>) =>
  request(app)
    .post(buildPath(endpoints.createJob))
    .set(auth ?? (await headers()))
    .send(body);
const getJob = async (jobId: string, auth?: Record<string, string>) =>
  request(app)
    .get(buildPath(endpoints.getJob, { jobId }))
    .set(auth ?? (await headers()));
const listIds = async (auth?: Record<string, string>) => {
  const res = await request(app)
    .get(buildPath(endpoints.listJobs))
    .set(auth ?? (await headers()));
  expect(res.status).toBe(200);
  return (res.body.items as { id: string }[]).map(({ id }) => id);
};

/** Everything that creating a job may change, in every workspace. */
const snapshot = async () => ({
  jobs: await database.prisma.job.findMany({ orderBy: { id: "asc" } }),
  audit: await database.prisma.auditEvent.findMany({ orderBy: { id: "asc" } }),
});

const seededJobs = () => database.prisma.job.count({ where: { workspaceId: workspace, title: { not: valid.title } } });

describe("creating a job", () => {
  it("returns the saved job itself, as a draft", async () => {
    const res = await create(valid);
    expect(res.status).toBe(201);
    const job = JobSchema.strict().parse(res.body);
    expect(job).toMatchObject({ ...valid, workspaceId: workspace, status: "DRAFT" });

    const row = await database.prisma.job.findUniqueOrThrow({
      where: { id: job.id },
      include: { requirements: true },
    });
    expect(row).toMatchObject({ ...valid, workspaceId: workspace, status: "DRAFT" });
    expect(row.requirements).toEqual([]);
  });

  it("trims every field and keeps line breaks inside the description", async () => {
    const res = await create({
      title: "  Platform Engineer ",
      department: "\tInfrastructure ",
      location: " Pune\n",
      description: "\n\n First line\n\n  Second line \n",
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      title: "Platform Engineer",
      department: "Infrastructure",
      location: "Pune",
      description: "First line\n\n  Second line",
    });
  });

  it.each([
    ["left out", {}],
    ["null", { department: null, location: null }],
  ])("saves null when department and location are %s", async (_name, optional) => {
    const { title, description } = valid;
    const res = await create({ title, description, ...optional });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ department: null, location: null });
    const row = await database.prisma.job.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row).toMatchObject({ department: null, location: null });
  });

  it("accepts text at each limit", async () => {
    const res = await create({
      title: "t".repeat(200),
      department: "d".repeat(120),
      location: "l".repeat(120),
      description: "é".repeat(50_000),
    });
    expect(res.status).toBe(201);
    expect(res.body.description).toHaveLength(50_000);
  });

  it("keeps zero-width characters inside visible text", async () => {
    // Some scripts and emoji need them.
    const description = "Join the \u{1F469}\u200D\u{1F4BB} team";
    const res = await create({ ...valid, description });
    expect(res.status).toBe(201);
    expect(res.body.description).toBe(description);
  });

  it("checks long runs of invisible characters quickly", async () => {
    const description = `\u200B${"\uFEFF\u200D ".repeat(16_000)}a`;
    const startedAt = performance.now();
    expect((await create({ ...valid, description })).status).toBe(201);
    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });

  it("shows the job in the list and on its own", async () => {
    const { body: job } = await create(valid);
    expect(await listIds()).toContain(job.id);
    const detail = await getJob(job.id);
    expect(detail.status).toBe(200);
    expect(detail.body).toEqual({ job, requirements: [] });
  });

  it("allows two identical jobs", async () => {
    const [first, second] = [await create(valid), await create(valid)];
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(first.body.id).not.toBe(second.body.id);
    expect(await listIds()).toEqual(expect.arrayContaining([first.body.id, second.body.id]));
    expect(await database.prisma.auditEvent.count()).toBe(2);
  });
});

describe("repeating a request with its idempotency key", () => {
  const keyed = () => ({ ...valid, idempotencyKey: randomUUID() });

  it("returns the job that the first request created, and records it once", async () => {
    const body = keyed();
    // As if this answer was lost on the way.
    const first = await create(body);
    const again = await create(body);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body).toEqual(first.body);
    expect(JobSchema.strict().safeParse(first.body).success).toBe(true);
    expect(await listIds()).toHaveLength(1 + (await seededJobs()));
    expect(await database.prisma.auditEvent.count()).toBe(1);
  });

  it("creates one job when the requests arrive at the same time", async () => {
    const body = keyed();
    const auth = await headers();
    const answers = await Promise.all(Array.from({ length: 5 }, () => create(body, auth)));
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(answers.map((answer) => answer.body.id)).size).toBe(1);
    expect(await database.prisma.auditEvent.count()).toBe(1);
  });

  it("returns the job as it is now", async () => {
    const body = keyed();
    const { body: job } = await create(body);
    await database.prisma.job.update({ where: { id: job.id }, data: { status: "READY" } });
    expect((await create(body)).body).toMatchObject({ id: job.id, status: "READY" });
  });

  it("creates another job for a new key, also with the same details", async () => {
    const [first, second] = [await create(keyed()), await create(keyed())];
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(first.body.id).not.toBe(second.body.id);
  });

  it("treats details that differ only in spaces around them as the same", async () => {
    const body = keyed();
    const first = await create(body);
    expect((await create({ ...body, title: ` ${body.title}\n` })).body.id).toBe(first.body.id);
  });

  it.each(["title", "department", "location", "description"])("refuses the key with another %s", async (field) => {
    const body = keyed();
    await create(body);
    const before = await snapshot();
    const res = await create({ ...body, [field]: "Something else" });
    expect([res.status, res.body.error.code]).toEqual([409, "CONFLICT"]);
    expect(JSON.stringify(res.body)).not.toContain("Zephyr");
    expect(await snapshot()).toEqual(before);
  });

  it("returns the same job for emoji and other scripts, and stores them unchanged", async () => {
    const details = {
      title: "👩‍💻 इंजीनियर 𠮷",
      department: "मंच ❤️",
      location: "東京 🇯🇵",
      // Two ways to write the same letter, which must not become one.
      description: "Inge\u0301nieur, Ing\u00E9nieur\r\n\u200Fמהנדס\u200F a\uFFFDb",
    };
    const body = { ...details, idempotencyKey: randomUUID() };
    const first = await create(body);
    const again = await create(body);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body).toEqual(first.body);
    expect(first.body).toMatchObject(details);
    expect(await database.prisma.job.findUniqueOrThrow({ where: { id: first.body.id } })).toMatchObject(details);
  });

  it("refuses half an emoji every time, instead of saving other text", async () => {
    const before = await snapshot();
    const body = { ...keyed(), title: "Engineer \uD83D" };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await create(body);
      expect([res.status, res.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    }
    expect(await snapshot()).toEqual(before);
    // The key was not used up, so the corrected text can have it.
    expect((await create({ ...body, title: "Engineer 👩" })).status).toBe(201);
  });

  it("keeps keys apart by user and by workspace", async () => {
    const body = keyed();
    const first = await create(body);
    // A colleague in the same workspace, and the same colleague in another one.
    await database.prisma.workspaceMember.create({
      data: { workspaceId: workspace, userId: testUsers.outsider.id },
    });
    const colleague = await create(body, await headers(testUsers.outsider));
    const elsewhere = await create(body, await headers(testUsers.outsider, otherWorkspace));
    expect([first.status, colleague.status, elsewhere.status]).toEqual([201, 201, 201]);
    expect(new Set([first, colleague, elsewhere].map((answer) => answer.body.id)).size).toBe(3);
    expect(elsewhere.body.workspaceId).toBe(otherWorkspace);
  });

  describe("in a workspace whose UUID is written with other letter casing", () => {
    // The fixture IDs hold only digits, so they look the same in any casing.
    const lettered = "abcdef01-abcd-4abc-8abc-abcdefabcdef";
    const mixed = "AbCdEf01-aBcD-4AbC-8aBc-ABCDEFabcdef";
    const jobs = () => database.prisma.job.findMany({ where: { workspaceId: lettered } });
    const events = () => database.prisma.auditEvent.findMany({ where: { workspaceId: lettered } });

    beforeEach(async () => {
      await database.prisma.workspace.create({
        data: { id: lettered, name: "Lettered", slug: "lettered" },
      });
      await database.prisma.workspaceMember.create({
        data: { workspaceId: lettered, userId: testUsers.recruiter.id },
      });
    });

    it.each([
      ["lower case first", [lettered, lettered.toUpperCase(), mixed]],
      ["upper case first", [lettered.toUpperCase(), mixed, lettered]],
    ])("returns the same job and records it once, %s", async (_name, spellings) => {
      const body = keyed();
      const answers = [];
      for (const spelling of spellings) {
        answers.push(await create(body, await headers(testUsers.recruiter, spelling)));
      }
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
      const [first] = answers;
      for (const answer of answers) expect(answer.body).toEqual(first?.body);
      expect(first?.body.workspaceId).toBe(lettered);
      expect((await jobs()).map(({ id }) => id)).toEqual([first?.body.id]);
      expect(await events()).toMatchObject([{ action: "JOB_CREATED", entityId: first?.body.id }]);
    });

    it("creates one job when the requests arrive at the same time", async () => {
      const body = keyed();
      const auths = await Promise.all(
        [lettered, lettered.toUpperCase(), mixed].map((id) => headers(testUsers.recruiter, id)),
      );
      const answers = await Promise.all(auths.map((auth) => create(body, auth)));
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(new Set(answers.map((answer) => answer.body.id)).size).toBe(1);
      expect(await jobs()).toHaveLength(1);
      expect(await events()).toMatchObject([{ action: "JOB_CREATED" }]);
    });

    it("still refuses the key with other details", async () => {
      const body = keyed();
      await create(body, await headers(testUsers.recruiter, lettered));
      const before = await snapshot();
      const upper = await headers(testUsers.recruiter, lettered.toUpperCase());
      const res = await create({ ...body, title: "Something else" }, upper);
      expect([res.status, res.body.error.code]).toEqual([409, "CONFLICT"]);
      expect(await snapshot()).toEqual(before);
    });

    it("still refuses someone who is not a member", async () => {
      const body = keyed();
      await create(body, await headers(testUsers.recruiter, lettered));
      const before = await snapshot();
      const res = await create(body, await headers(testUsers.outsider, lettered.toUpperCase()));
      expect([res.status, res.body.error.code]).toEqual([403, "FORBIDDEN"]);
      expect(await snapshot()).toEqual(before);
    });

    // PostgreSQL itself would read the first two as the same UUID.
    it.each([
      ["in braces", `{${lettered}}`],
      ["without hyphens", lettered.replaceAll("-", "")],
      ["cut short", lettered.slice(0, -1)],
      ["with a letter that is not hexadecimal", lettered.replace("a", "g")],
    ])("refuses a workspace UUID %s, and saves nothing", async (_name, malformed) => {
      const before = await snapshot();
      const res = await create(keyed(), await headers(testUsers.recruiter, malformed));
      expect([res.status, res.body.error.code]).toEqual([400, "WORKSPACE_REQUIRED"]);
      expect(await snapshot()).toEqual(before);
    });
  });

  it("does not let a key choose or reveal a job's ID", async () => {
    const res = await create({ ...valid, idempotencyKey: fixtureIds.job });
    expect(res.status).toBe(201);
    expect(res.body.id).not.toBe(fixtureIds.job);
  });
});

describe("the audit event", () => {
  it("records once who created which job, in which request", async () => {
    const res = await create(valid, { ...(await headers()), "x-request-id": "create-job-request" });
    const events = await database.prisma.auditEvent.findMany();
    expect(events).toEqual([
      {
        id: expect.any(String),
        workspaceId: workspace,
        actorType: "RECRUITER",
        actorId: testUsers.recruiter.id,
        actorName: null,
        action: "JOB_CREATED",
        entityType: "JOB",
        entityId: res.body.id,
        summary: "Job created from a pasted description",
        requestId: "create-job-request",
        createdAt: expect.any(Date),
      },
    ]);
  });

  it("holds none of the job's text, and neither do the logs", async () => {
    expect((await create(valid)).status).toBe(201);
    const written = JSON.stringify(await database.prisma.auditEvent.findMany()) + logs.join("");
    expect(written).toContain("JOB_CREATED");
    for (const secret of ["Zephyr", "Infrastructure", "Pune", "Quokka", "runbooks"]) {
      expect(written).not.toContain(secret);
    }
  });

  it("takes the job with it when it cannot be saved", async () => {
    const before = await snapshot();
    let inserted = 0;
    // The real database, where only saving the audit event fails.
    const prisma = database.prisma.$extends({
      query: {
        auditEvent: {
          createMany: async () => {
            throw new Error(`Could not save ${valid.title}`);
          },
        },
        job: {
          create: async ({ args, query }) => {
            const job = await query(args);
            inserted += 1;
            return job;
          },
        },
      },
    }) as unknown as PrismaClient;
    const failing = testApp({ backend: testBackend(prisma, supabase.url) });

    const res = await request(failing.app)
      .post(buildPath(endpoints.createJob))
      .set(await headers())
      .send(valid);
    expect([res.status, res.body.error.code]).toEqual([500, "INTERNAL_ERROR"]);
    // The job had been inserted, so it was rolled back and not merely skipped.
    expect(inserted).toBe(1);
    expect(await snapshot()).toEqual(before);
    expect(JSON.stringify(res.body) + failing.logs.join("")).not.toContain("Zephyr");
  });
});

describe("invalid requests", () => {
  const { description: _description, ...withoutDescription } = valid;
  const { title: _title, ...withoutTitle } = valid;
  const cases: [string, object, string][] = [
    ["no title", withoutTitle, "body.title"],
    ["a blank title", { ...valid, title: " \n " }, "body.title"],
    ["a zero-width title", { ...valid, title: "\u200B\u200B" }, "body.title"],
    [
      "a title of zero-width characters and spaces",
      { ...valid, title: " \u200B \u200C\n\u200D\u2060\uFEFF " },
      "body.title",
    ],
    ["a title that is too long", { ...valid, title: "a".repeat(201) }, "body.title"],
    ["a NUL in the title", { ...valid, title: "a\0b" }, "body.title"],
    ["an invisible department", { ...valid, department: "\u00AD" }, "body.department"],
    ["an invisible location", { ...valid, location: "\u3164" }, "body.location"],
    ["a title that is only a soft hyphen", { ...valid, title: "\u00AD" }, "body.title"],
    ["a title that is only a Hangul filler", { ...valid, title: "\u3164" }, "body.title"],
    ["a key that is not a UUID", { ...valid, idempotencyKey: "again" }, "body.idempotencyKey"],
    ...(["title", "department", "location", "description"] as const).flatMap(
      (field): [string, object, string][] => [
        [`half an emoji in the ${field}`, { ...valid, [field]: "a\uD83D" }, `body.${field}`],
        [`the other half in the ${field}`, { ...valid, [field]: "\uDC69a" }, `body.${field}`],
      ],
    ),
    ["an empty department", { ...valid, department: "" }, "body.department"],
    ["a department that is too long", { ...valid, department: "a".repeat(121) }, "body.department"],
    ["a NUL in the department", { ...valid, department: "a\0b" }, "body.department"],
    ["a location that is too long", { ...valid, location: "a".repeat(121) }, "body.location"],
    ["a NUL in the location", { ...valid, location: "a\0b" }, "body.location"],
    ["no description", withoutDescription, "body.description"],
    ["a null description", { ...valid, description: null }, "body.description"],
    ["a description that is not text", { ...valid, description: 42 }, "body.description"],
    ["an empty description", { ...valid, description: "" }, "body.description"],
    ["a blank description", { ...valid, description: " \n\t\u00A0 " }, "body.description"],
    ["a zero-width description", { ...valid, description: "\u200B\u200B" }, "body.description"],
    [
      "a description of zero-width characters and spaces",
      { ...valid, description: " \u200B \u200C\n\u200D\u2060\uFEFF " },
      "body.description",
    ],
    [
      "a description that is too long",
      { ...valid, description: "a".repeat(50_001) },
      "body.description",
    ],
    ["a NUL in the description", { ...valid, description: "a\0b" }, "body.description"],
    ["a workspace ID", { ...valid, workspaceId: workspace }, "body"],
    ["another workspace's ID", { ...valid, workspaceId: otherWorkspace }, "body"],
    ["a status", { ...valid, status: "READY" }, "body"],
    ["an ID", { ...valid, id: fixtureIds.job }, "body"],
    ["a creator", { ...valid, createdBy: testUsers.outsider.id }, "body"],
  ];

  it.each(cases)("refuses %s and saves nothing", async (_name, body, path) => {
    const before = await snapshot();
    const res = await create(body);
    expect([res.status, res.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    // One problem, named once.
    expect(res.body.error.details).toEqual([{ path, message: expect.stringMatching(/\S/) }]);
    expect(await snapshot()).toEqual(before);
  });
});

describe("access", () => {
  it("refuses everyone who is not a member, and saves nothing", async () => {
    const before = await snapshot();
    const { Authorization } = await headers();
    const expired = await supabase.signToken({ sub: testUsers.recruiter.id }, { expiresIn: "-1m" });
    const attempts: [Record<string, string>, number, string][] = [
      [{ "x-workspace-id": workspace }, 401, "UNAUTHENTICATED"],
      [
        { "x-workspace-id": workspace, Authorization: `Bearer ${expired}` },
        401,
        "UNAUTHENTICATED",
      ],
      [{ Authorization }, 400, "WORKSPACE_REQUIRED"],
      [{ Authorization, "x-workspace-id": "not-a-uuid" }, 400, "WORKSPACE_REQUIRED"],
      [await headers(testUsers.outsider), 403, "FORBIDDEN"],
      [await headers(testUsers.newcomer), 403, "FORBIDDEN"],
      [await headers(testUsers.recruiter, otherWorkspace), 403, "FORBIDDEN"],
      // A workspace that does not exist.
      [await headers(testUsers.recruiter, fixtureIds.job), 403, "FORBIDDEN"],
    ];
    for (const [auth, status, code] of attempts) {
      const res = await create(valid, auth);
      expect([res.status, res.body.error.code]).toEqual([status, code]);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("checks access before it looks at the body", async () => {
    const res = await create({ workspaceId: workspace }, await headers(testUsers.outsider));
    expect([res.status, res.body.error.code]).toEqual([403, "FORBIDDEN"]);
  });

  it("keeps each workspace's jobs to itself", async () => {
    const outsider = await headers(testUsers.outsider, otherWorkspace);
    const ours = await create(valid);
    const theirs = await create(valid, outsider);
    expect([ours.status, theirs.status]).toEqual([201, 201]);
    expect(theirs.body.workspaceId).toBe(otherWorkspace);

    expect(await listIds(outsider)).toEqual([theirs.body.id]);
    expect(await listIds()).not.toContain(theirs.body.id);
    expect((await getJob(ours.body.id, outsider)).status).toBe(404);
    expect((await getJob(theirs.body.id)).status).toBe(404);

    const event = await database.prisma.auditEvent.findFirstOrThrow({
      where: { entityId: theirs.body.id },
    });
    expect(event).toMatchObject({ workspaceId: otherWorkspace, actorId: testUsers.outsider.id });
  });
});
