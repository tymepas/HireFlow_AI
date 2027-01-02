import { execFile } from "node:child_process";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { SourcePassage } from "@hireflow/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readDataApi } from "../scripts/data-api.js";
import { runInterviewCheck } from "../scripts/interview-check.js";
import { createSourceCheck, runQueryCheck } from "../scripts/query-check.js";
import { runResumeCheck } from "../scripts/resume-check.js";
import { runReviewCheck } from "../scripts/review-check.js";
import { createDocumentStorage, documentPath } from "../src/services/document-storage.service.js";
import { projectRefFromDatabaseUrl, projectRefFromUrl } from "../src/utils/supabase-project.js";
import { testApp, testBackend } from "./helpers.js";
import { seedFixtures, startTestDatabase, type TestDatabase } from "./support/database.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

const REF = "abcdefghijklmnopqrst";

describe("project references", () => {
  it("come from the API URL and both kinds of connection string", () => {
    expect(projectRefFromUrl(`https://${REF}.supabase.co`)).toBe(REF);
    const pooler = `postgresql://postgres.${REF}:pw@aws-0-x.pooler.supabase.com:5432/postgres`;
    expect(projectRefFromDatabaseUrl(pooler)).toBe(REF);
    expect(projectRefFromDatabaseUrl(`postgresql://postgres:pw@db.${REF}.supabase.co/postgres`)).toBe(
      REF,
    );
    expect(projectRefFromDatabaseUrl("postgresql://postgres:pw@localhost/postgres")).toBeNull();
  });
});

describe("what an answer from the Data API proves", () => {
  it.each([
    ["a normal answer", 200, {}],
    ["a missing table", 404, { code: "PGRST205" }],
    ["a schema that is not exposed", 406, { code: "PGRST106" }],
  ])("is on, after %s", (_name, status, body) => {
    expect(readDataApi({ status, body }).isOn).toBe(true);
  });

  it.each([
    ["the answer seen when it is off", 503, { code: "PGRST002" }],
    ["a wrong key", 401, { message: "Invalid API key" }],
    ["a refusal", 403, null],
    ["a gateway error", 502, null],
    ["an unknown address", 404, { message: "no Route matched" }],
  ])("is nothing certain, after %s", (_name, status, body) => {
    expect(readDataApi({ status, body }).isOn).toBe(false);
  });

  it("is nothing certain when it does not answer", () => {
    expect(readDataApi(null)).toEqual({ isOn: false, detail: "It did not answer" });
  });
});

describe("checking the source of a passage", () => {
  const isInSource = createSourceCheck(
    [
      { id: "resume-1", candidateId: "asha", text: "Built TypeScript APIs." },
      { id: "resume-2", candidateId: "bruno", text: "Operated Kubernetes clusters." },
    ],
    [
      { id: "note-1", candidateId: "asha", text: "Deployed two services to Kubernetes." },
      { id: "note-2", candidateId: "bruno", text: "Mentored two engineers." },
    ],
  );
  const resume = (sourceDocumentId: string, passage: string): SourcePassage => ({
    sourceType: "resume",
    sourceDocumentId,
    interviewNoteId: null,
    page: null,
    section: null,
    passage,
  });
  const note = (interviewNoteId: string, passage: string): SourcePassage => ({
    sourceType: "interview_note",
    sourceDocumentId: null,
    interviewNoteId,
    page: null,
    section: null,
    passage,
  });

  it("accepts a candidate's own resume and interview note", () => {
    expect(isInSource("asha", resume("resume-1", "Built TypeScript APIs"))).toBe(true);
    expect(isInSource("asha", note("note-1", "Deployed two services"))).toBe(true);
  });

  it.each([
    ["a passage that is not in the note", note("note-1", "Led a team")],
    ["another candidate's note", note("note-2", "Mentored two engineers")],
    ["another candidate's resume", resume("resume-2", "Operated Kubernetes clusters")],
    ["a note's words cited as the resume", resume("resume-1", "Deployed two services")],
    ["a resume's words cited as the note", note("note-1", "Built TypeScript APIs")],
    ["a note's ID cited as a resume", resume("note-1", "Deployed two services")],
    ["an unknown note", note("note-9", "Deployed two services")],
  ])("refuses %s", (_name, source) => {
    expect(isInSource("asha", source)).toBe(false);
  });
});

describe("with the local stand-in", () => {
  let supabase: FakeSupabase;
  let database: TestDatabase;

  beforeAll(async () => {
    [supabase, database] = await Promise.all([
      startFakeSupabase(Object.values(testUsers)),
      startTestDatabase(),
    ]);
  }, 60_000);
  afterAll(async () => {
    await Promise.all([supabase?.stop(), database?.stop()]);
  });

  it("stores, reads and deletes a document without replacing an existing one", async () => {
    const storage = createDocumentStorage(supabase.url, "sb_secret_test");
    const path = documentPath({ workspaceId: "w", ownerId: "o", documentId: "d" });
    const bytes = new TextEncoder().encode("Synthetic resume");

    await storage.upload(path, bytes, "text/plain");
    expect(await storage.download(path)).toEqual(bytes);
    await expect(storage.upload(path, bytes, "text/plain")).rejects.toThrow(/Could not store/);
    await storage.remove([path]);
    await expect(storage.download(path)).rejects.toThrow(/Could not read/);
    expect(await storage.describeBucket()).toEqual({ isPublic: false });
  });

  const run = async (script: string, args: string[] = []) => {
    const cwd = fileURLToPath(new URL("..", import.meta.url));
    const env = {
      ...process.env,
      NODE_ENV: "test",
      SUPABASE_URL: supabase.url,
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test",
      DATABASE_URL: database.databaseUrl,
    };
    return promisify(execFile)(
      process.execPath,
      ["--import", "tsx", `scripts/${script}.ts`, ...args],
      { cwd, env },
    ).catch((error: { stdout: string; stderr: string }) => error);
  };

  it("grants access more than once without harm", async () => {
    const args = [testUsers.newcomer.id, "demo", "Demo workspace"];
    for (let i = 0; i < 2; i += 1) {
      expect((await run("grant-access", args)).stdout).toContain('can now use workspace "demo"');
    }
    const members = await database.db.query("SELECT * FROM workspace_members");
    expect(members.rows).toHaveLength(1);
    expect((await run("grant-access", ["not-an-id", "demo"])).stderr).toContain("Usage:");
  }, 30_000);

  it("refuses to write to a project that was not named", async () => {
    const { stdout, stderr } = await run("verify-review", ["another-project"]);
    expect(stderr).toMatch(/Name the development project/);
    expect(stdout).not.toContain("Your HireFlow email");
  });

  it("reports problems with a project without printing secrets", async () => {
    supabase.state.bucketPublic = true;
    const { stdout } = await run("check-supabase");
    expect(stdout).toContain("PASS  Sign-in uses asymmetric signing keys");
    expect(stdout).toContain("FAIL  The bucket is private");
    // The stand-in is not a Supabase project, and the tests apply the SQL directly.
    expect(stdout).toContain("FAIL  DATABASE_URL and SUPABASE_URL point to the same project");
    expect(stdout).toContain("FAIL  The tables were not created by HireFlow");
    expect(stdout).not.toContain("sb_secret_test");
    expect(stdout).not.toContain(database.databaseUrl);
  }, 30_000);

  it("never reports that the Data API is off without proof", async () => {
    const answers: [number, object, string][] = [
      [200, {}, "FAIL  The Data API is on. It answered 200"],
      [401, { message: "Invalid API key" }, "INCONCLUSIVE  Whether the Data API is off. It answered 401,"],
      [500, {}, "INCONCLUSIVE  Whether the Data API is off. It answered 500,"],
      [503, { code: "PGRST002" }, "INCONCLUSIVE  Whether the Data API is off. It answered 503 PGRST002,"],
    ];
    for (const [status, body, expected] of answers) {
      supabase.state.dataApi = { status, body };
      const { stdout } = await run("check-supabase");
      expect(stdout).toContain(expected);
      expect(stdout).not.toMatch(/PASS.*Data API|All checks passed/);
    }
  }, 30_000);

  // Last: these keep a connection open, and the stand-in database serves one client.
  describe("checks for a real project", () => {
    let server: Server;
    let common: {
      prisma: TestDatabase["prisma"];
      apiUrl: string;
      token: string;
      userId: string;
      log: (line: string) => void;
    };
    let lines: string[];

    beforeAll(async () => {
      await seedFixtures(database.prisma);
      const { app } = testApp({
        env: { DATABASE_URL: database.databaseUrl },
        backend: testBackend(database.prisma, supabase.url),
      });
      server = await new Promise<Server>((resolve) => {
        const listening = app.listen(0, () => resolve(listening));
      });
      const { id, email } = testUsers.recruiter;
      common = {
        prisma: database.prisma,
        apiUrl: `http://localhost:${(server.address() as AddressInfo).port}`,
        token: await supabase.signToken({ sub: id, email }),
        userId: id,
        log: (line) => void lines.push(line),
      };
    });
    beforeEach(() => {
      lines = [];
    });
    afterAll(() => server?.close());
    const failed = () => lines.filter((line) => line.startsWith("FAIL"));

    it("review synthetic evidence and clean up", async () => {
      const counts = async () => [
        await database.prisma.workspace.count(),
        await database.prisma.job.count(),
        await database.prisma.evidenceChangeProposal.count(),
      ];
      const before = await counts();
      const failures = await runReviewCheck(common);
      expect(failed()).toEqual([]);
      expect(failures).toBe(0);
      expect(lines).toContain("KEPT  4 audit events, which hold no candidate data");
      expect(await counts()).toEqual(before);
    }, 40_000);

    it("take synthetic resumes to approved evidence, and do not repeat it", async () => {
      const options = {
        ...common,
        storage: createDocumentStorage(supabase.url, "sb_secret_test"),
        supabaseUrl: supabase.url,
        publishableKey: "sb_publishable_test",
        workspaceSlug: "northwind-demo",
      };
      const failures = await runResumeCheck(options);
      expect(failed()).toEqual([]);
      expect(failures).toBe(0);
      const candidates = await database.prisma.candidate.count();

      lines = [];
      await runResumeCheck(options);
      expect(lines.join()).toContain("already in this job");
      expect(await database.prisma.candidate.count()).toBe(candidates);
    }, 40_000);

    it("answer questions about the candidates that are there", async () => {
      // Runs after the resume check, so there is approved and waiting evidence.
      const failures = await runQueryCheck({ ...common, workspaceSlug: "northwind-demo" });
      expect(failed()).toEqual([]);
      expect(failures).toBe(0);
    }, 40_000);

    it("take a candidate through an interview once", async () => {
      const options = { ...common, workspaceSlug: "northwind-demo" };
      const failures = await runInterviewCheck(options);
      expect(failed()).toEqual([]);
      expect(failures).toBe(0);
      lines = [];
      expect(await runInterviewCheck(options)).toBe(0);
      expect(lines.join()).toContain("Nothing was changed");
    }, 40_000);

    it("answer questions about evidence that came from an interview note", async () => {
      // Runs after the interview check, which approved one such suggestion.
      const fromNotes = await database.prisma.evidenceItem.findMany({
        where: { origin: "INTERVIEW_UPDATE", ledger: { job: { workspace: { slug: "northwind-demo" } } } },
      });
      expect(fromNotes.map(({ state }) => state)).toEqual(["partial"]);

      const failures = await runQueryCheck({ ...common, workspaceSlug: "northwind-demo" });
      expect(failed()).toEqual([]);
      expect(failures).toBe(0);
    }, 40_000);
  });
});
