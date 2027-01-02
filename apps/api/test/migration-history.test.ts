import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient } from "../src/repositories/prisma.js";
import { prismaCli, runTypeScript } from "./support/prisma-cli.js";

/**
 * Prisma creates `_prisma_migrations` itself, so only the real CLI shows whether it
 * ends up protected. The databases start with Supabase's roles and default grants.
 */
const PROTECTION = "20270102090000_protect_migration_history";
const NEWEST = "20270103090000_job_audit_actions";
const prismaFolder = fileURLToPath(new URL("../prisma", import.meta.url));
const migrations = readdirSync(join(prismaFolder, "migrations"))
  .filter((name) => /^\d/.test(name))
  .sort();

async function startLikeSupabase() {
  const db = await PGlite.create();
  await db.exec(`
    SET TIME ZONE 'UTC';
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;`);
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  await server.start();
  return {
    db,
    env: { DATABASE_URL: `postgresql://postgres@${server.getServerConn()}/postgres` },
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
}
type Database = Awaited<ReturnType<typeof startLikeSupabase>>;

const as = async (db: PGlite, role: string, sql: string) => {
  await db.exec(`SET ROLE ${role}`);
  try {
    return await db.query(sql);
  } finally {
    await db.exec("RESET ROLE");
  }
};
const TABLE = "public._prisma_migrations";
const INSERT = `INSERT INTO ${TABLE} (id, checksum, migration_name) VALUES ('x', 'x', 'x')`;

/** Applies only the migrations before this one, as if the later ones did not exist yet. */
async function deployBefore(migration: string, { env }: Database): Promise<string[]> {
  const folder = mkdtempSync(join(tmpdir(), "hireflow-earlier-"));
  cpSync(prismaFolder, folder, { recursive: true });
  const later = migrations.filter((name) => name >= migration);
  for (const name of later) rmSync(join(folder, "migrations", name), { recursive: true });
  const config = join(folder, "prisma.config.mjs");
  const settings = {
    schema: join(folder, "schema.prisma"),
    migrations: { path: join(folder, "migrations") },
    datasource: { url: `${env.DATABASE_URL}?sslmode=disable` },
  };
  writeFileSync(config, `export default ${JSON.stringify(settings)};`);
  await prismaCli(["migrate", "deploy", "--config", config], {});
  rmSync(folder, { recursive: true });
  return later;
}

describe.each([
  ["a new database", undefined],
  ["a database from before the history was protected", PROTECTION],
  ["a database with all earlier migrations", NEWEST],
])("on %s", (_kind, firstMissing) => {
  let database: Database;
  let output: string;
  let missing = migrations;

  beforeAll(async () => {
    database = await startLikeSupabase();
    if (firstMissing) missing = await deployBefore(firstMissing, database);
    if (firstMissing === PROTECTION) {
      // The problem: a public role can read the history and add to it.
      expect((await as(database.db, "anon", `SELECT * FROM ${TABLE}`)).rows).toHaveLength(
        migrations.length - missing.length,
      );
    }
    output = await prismaCli(["migrate", "deploy"], database.env);
  }, 60_000);
  afterAll(() => database?.stop());

  it("applies what is missing, and nothing twice", async () => {
    expect(output).toContain("successfully applied");
    expect(migrations.at(-1)).toBe(NEWEST);
    expect(migrations.filter((name) => output.includes(name))).toEqual(missing);
    expect(await prismaCli(["migrate", "deploy"], database.env)).toContain("No pending migrations");
    expect(await prismaCli(["migrate", "status"], database.env)).toContain("up to date");
  }, 30_000);

  it.each(["anon", "authenticated"])("gives %s no access to the migration history", async (role) => {
    for (const sql of [
      `SELECT * FROM ${TABLE}`,
      INSERT,
      `UPDATE ${TABLE} SET checksum = 'x'`,
      `DELETE FROM ${TABLE}`,
      `TRUNCATE ${TABLE}`,
    ]) {
      await expect(as(database.db, role, sql)).rejects.toThrow(/permission denied/);
    }
  });

  it("stays closed if the grants ever come back", async () => {
    await database.db.exec(`GRANT SELECT, INSERT ON ${TABLE} TO anon`);
    expect((await as(database.db, "anon", `SELECT * FROM ${TABLE}`)).rows).toEqual([]);
    await expect(as(database.db, "anon", INSERT)).rejects.toThrow(/row-level security/);
    const problem = await runTypeScript(["scripts/check-supabase.ts"], checkEnv(database));
    expect(problem).toContain("FAIL  The public API roles have no access to the migration history");
    await database.db.exec(`REVOKE ALL ON ${TABLE} FROM anon`);
  }, 30_000);

  it("keeps the history readable for the owner, and passes supabase:check", async () => {
    const { rows } = await database.db.query(`SELECT * FROM ${TABLE} WHERE finished_at IS NOT NULL`);
    expect(rows).toHaveLength(migrations.length);
    const report = await runTypeScript(["scripts/check-supabase.ts"], checkEnv(database));
    expect(report).toContain(`PASS  ${migrations.length} of ${migrations.length} migrations are applied`);
    expect(report).toContain("PASS  Row level security is on for every table");
    expect(report).toContain("PASS  The public API roles have no access to the migration history");
  }, 30_000);
});

describe("the audit actions, on a database that is in use", () => {
  const workspaceId = "00000000-0000-4000-8000-00000000a001";
  const draft = "00000000-0000-4000-8000-00000000b001";
  let database: Database;

  const rows = async (sql: string) => (await database.db.query(sql)).rows;
  const actions = async () =>
    (await rows(`SELECT unnest(enum_range(NULL::"AuditAction"))::text AS action`)).map(
      (row) => (row as { action: string }).action,
    );
  /** Every row as text, so that nothing is lost in a conversion, and every column. */
  const snapshot = async () => ({
    jobs: await rows("SELECT j::text, j.xmin::text FROM jobs j ORDER BY id"),
    requirements: await rows("SELECT r::text, r.xmin::text FROM job_requirements r ORDER BY id"),
    events: await rows("SELECT e::text, e.xmin::text FROM audit_events e ORDER BY id"),
    history: await rows(
      `SELECT migration_name, checksum, finished_at::text FROM ${TABLE} WHERE migration_name <> '${NEWEST}' ORDER BY 1`,
    ),
    columns: await rows(
      `SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`,
    ),
  });
  const insertEvent = (action: string) =>
    database.db.query(
      `INSERT INTO audit_events (id, workspace_id, actor_type, action, entity_type, entity_id, summary)
       VALUES (gen_random_uuid(), $1, 'RECRUITER', '${action}', 'JOB', $2, 'x')`,
      [workspaceId, draft],
    );

  beforeAll(async () => {
    database = await startLikeSupabase();
    await deployBefore(NEWEST, database);
    await database.db.exec(`
      INSERT INTO workspaces (id, name, slug, updated_at)
        VALUES ('${workspaceId}', 'Test', 'test', now());
      INSERT INTO jobs (id, workspace_id, title, description, status, updated_at)
        SELECT ('00000000-0000-4000-8000-00000000b00' || n)::uuid, '${workspaceId}', 'Job ' || n,
          'Requirements: Rust', status::"JobStatus", now()
        FROM unnest(ARRAY['DRAFT', 'ANALYZING', 'READY', 'FAILED', 'ARCHIVED'])
          WITH ORDINALITY AS t(status, n);
      INSERT INTO job_requirements
        (id, workspace_id, job_id, position, label, description, category, importance, source_excerpt, updated_at)
        VALUES (gen_random_uuid(), '${workspaceId}', '${draft}', 0, 'Rust', 'Rust', 'SKILL', 'REQUIRED', 'Rust', now());
      INSERT INTO audit_events (id, workspace_id, actor_type, action, entity_type, entity_id, summary)
        SELECT gen_random_uuid(), '${workspaceId}', 'RECRUITER', action, 'JOB', '${draft}', 'Event ' || action
        FROM unnest(enum_range(NULL::"AuditAction")) AS action;`);
  }, 60_000);
  afterAll(() => database?.stop());

  it("adds both, changes nothing that exists, and lets both be written", async () => {
    const before = await snapshot();
    const earlier = await actions();
    expect([before.jobs, before.events, before.history].map((list) => list.length)).toEqual([
      5,
      earlier.length,
      migrations.length - 1,
    ]);
    for (const action of ["JOB_REQUIREMENTS_APPROVED", "JOB_ANALYSIS_FAILED"]) {
      expect(earlier).not.toContain(action);
      await expect(insertEvent(action)).rejects.toThrow(/invalid input value for enum/);
    }

    expect(await prismaCli(["migrate", "deploy"], database.env)).toContain("successfully applied");

    expect(await snapshot()).toEqual(before);
    const [created, analyzed, ...rest] = earlier;
    expect(await actions()).toEqual([
      created,
      analyzed,
      "JOB_ANALYSIS_FAILED",
      "JOB_REQUIREMENTS_APPROVED",
      ...rest,
    ]);

    const prisma = createPrismaClient(database.env.DATABASE_URL, { maxConnections: 1, nodeEnv: "test" });
    try {
      for (const action of ["JOB_ANALYSIS_FAILED", "JOB_REQUIREMENTS_APPROVED"] as const) {
        await prisma.auditEvent.create({
          data: { workspaceId, actorType: "RECRUITER", action, entityType: "JOB", entityId: draft, summary: "x" },
        });
        expect(await prisma.auditEvent.count({ where: { action } })).toBe(1);
      }
      expect(await prisma.auditEvent.count()).toBe(earlier.length + 2);
    } finally {
      await prisma.$disconnect();
    }
  }, 60_000);
});

/** Nothing answers at this Supabase address. Only the database checks matter here. */
const checkEnv = ({ env }: Database) => ({
  ...env,
  SUPABASE_URL: "http://127.0.0.1:1",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test",
});
