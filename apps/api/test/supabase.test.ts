import { execFile } from "node:child_process";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runInterviewCheck } from "../scripts/interview-check.js";
import { runQueryCheck } from "../scripts/query-check.js";
import { runResumeCheck } from "../scripts/resume-check.js";
import { runReviewCheck } from "../scripts/review-check.js";
import { connectionConfig } from "../src/repositories/prisma.js";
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

describe("database connections", () => {
  const remote = "postgresql://u:p@db.example.com:5432/postgres?sslmode=disable&a=1";

  it("always use TLS for a remote server, whatever the URL says", () => {
    const config = connectionConfig(remote);
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
    expect(config.connectionString).toBe("postgresql://u:p@db.example.com:5432/postgres?a=1");
  });

  it("verify the server when a certificate authority is given", () => {
    expect(connectionConfig(remote, "CERT").ssl).toEqual({ ca: "CERT", rejectUnauthorized: true });
  });

  it("reject verify-full without a CA certificate", () => {
    const url = "postgresql://u:p@db.example.com:5432/postgres?sslmode=verify-full";
    expect(() => connectionConfig(url)).toThrow(/DATABASE_CA_CERT is not set/);
    expect(() => connectionConfig(url, undefined, "development")).toThrow(/DATABASE_CA_CERT is not set/);
  });

  it("reject verify-ca without a CA certificate", () => {
    const url = "postgresql://u:p@db.example.com:5432/postgres?sslmode=verify-ca";
    expect(() => connectionConfig(url)).toThrow(/DATABASE_CA_CERT is not set/);
  });

  it("accept verify-full when a CA certificate is provided", () => {
    const url = "postgresql://u:p@db.example.com:5432/postgres?sslmode=verify-full";
    const config = connectionConfig(url, "CERT", "production");
    expect(config.ssl).toEqual({ ca: "CERT", rejectUnauthorized: true });
    expect(config.connectionString).not.toContain("sslmode");
  });

  it("require a CA certificate in production", () => {
    expect(() => connectionConfig(remote, undefined, "production")).toThrow(
      /DATABASE_CA_CERT is required in production/,
    );
  });

  it("accept a production connection with a CA certificate", () => {
    const config = connectionConfig(remote, "CERT", "production");
    expect(config.ssl).toEqual({ ca: "CERT", rejectUnauthorized: true });
  });

  it("never downgrade explicit verification settings", () => {
    const url = "postgresql://u:p@db.example.com:5432/postgres?sslmode=verify-full";
    expect(() => connectionConfig(url, undefined, "production")).toThrow(/DATABASE_CA_CERT/);
  });

  it("allow unverified connections in development and test", () => {
    for (const env of ["development", "test", undefined]) {
      const config = connectionConfig(remote, undefined, env);
      expect(config.ssl).toEqual({ rejectUnauthorized: false });
    }
  });

  it("skip TLS for local databases", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const url = `postgresql://u:p@${host}:5432/postgres`;
      expect(connectionConfig(url, undefined, "test").ssl).toBe(false);
    }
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
  });
});
