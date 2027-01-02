import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prismaCli, runTypeScript } from "./support/prisma-cli.js";

/**
 * Prisma creates `_prisma_migrations` itself, so only the real CLI shows whether it
 * ends up protected. The databases start with Supabase's roles and default grants.
 */
const NEWEST = "20270102090000_protect_migration_history";
const prismaFolder = fileURLToPath(new URL("../prisma", import.meta.url));
const migrations = readdirSync(join(prismaFolder, "migrations")).filter((name) => /^\d/.test(name));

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

describe.each(["a new database", "a database with the earlier migrations"])("on %s", (kind) => {
  let database: Database;
  let output: string;

  beforeAll(async () => {
    database = await startLikeSupabase();
    if (kind !== "a new database") {
      const folder = mkdtempSync(join(tmpdir(), "hireflow-earlier-"));
      cpSync(prismaFolder, folder, { recursive: true });
      rmSync(join(folder, "migrations", NEWEST), { recursive: true });
      const config = join(folder, "prisma.config.mjs");
      const settings = {
        schema: join(folder, "schema.prisma"),
        migrations: { path: join(folder, "migrations") },
        datasource: { url: `${database.env.DATABASE_URL}?sslmode=disable` },
      };
      writeFileSync(config, `export default ${JSON.stringify(settings)};`);
      await prismaCli(["migrate", "deploy", "--config", config], {});
      rmSync(folder, { recursive: true });
      // The problem: a public role can read the history and add to it.
      expect((await as(database.db, "anon", `SELECT * FROM ${TABLE}`)).rows).toHaveLength(
        migrations.length - 1,
      );
    }
    output = await prismaCli(["migrate", "deploy"], database.env);
  }, 60_000);
  afterAll(() => database?.stop());

  it("applies what is missing, and nothing twice", async () => {
    expect(output).toContain("successfully applied");
    expect(output).toContain(NEWEST);
    expect(output.includes("_init")).toBe(kind === "a new database");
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

/** Nothing answers at this Supabase address. Only the database checks matter here. */
const checkEnv = ({ env }: Database) => ({
  ...env,
  SUPABASE_URL: "http://127.0.0.1:1",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test",
});
