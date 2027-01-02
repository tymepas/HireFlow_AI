import { jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { addDemoJob } from "../scripts/add-demo-job.js";
import { startTestDatabase, type TestDatabase } from "./support/database.js";

let database: TestDatabase;
beforeAll(async () => {
  database = await startTestDatabase();
}, 60_000);
beforeEach(async () => {
  await database.db.exec("TRUNCATE workspaces CASCADE");
  await database.prisma.workspace.create({ data: { id: workspaceId, name: "Demo", slug: "demo" } });
});
afterAll(() => database?.stop());

const { workspaceId, title, description } = jobFixture;
const jobs = () =>
  database.prisma.job.findMany({
    where: { workspaceId },
    include: { requirements: { orderBy: { position: "asc" } } },
    orderBy: { createdAt: "asc" },
  });

it("adds one READY job with its requirements, however often it runs", async () => {
  expect(await addDemoJob(database.prisma, workspaceId)).toEqual({ added: true, unapproved: 0 });
  const before = await jobs();
  expect(before).toMatchObject([{ title, status: "READY" }]);
  expect(before[0]?.requirements).toHaveLength(requirementFixtures.length);
  expect(await addDemoJob(database.prisma, workspaceId)).toEqual({ added: false, unapproved: 0 });
  expect(await jobs()).toEqual(before);
});

it.each(["DRAFT", "ANALYZING", "FAILED"] as const)(
  "adds it next to a %s job with the same text, and leaves that one alone",
  async (status) => {
    await database.prisma.job.create({
      data: {
        workspaceId,
        title,
        description,
        status,
        requirements: {
          create: { label: "Mine", description: "Mine", category: "SKILL", importance: "REQUIRED", position: 0, sourceExcerpt: "x" },
        },
      },
    });
    const [mine] = await jobs();
    expect(await addDemoJob(database.prisma, workspaceId)).toEqual({ added: true, unapproved: 1 });
    const after = await jobs();
    expect(after).toHaveLength(2);
    expect(after).toContainEqual(mine);
    expect(after.filter((job) => job.status === "READY")).toHaveLength(1);
    expect(await addDemoJob(database.prisma, workspaceId)).toEqual({ added: false, unapproved: 1 });
    expect(await jobs()).toEqual(after);
  },
);
