/* eslint-disable no-console -- a command-line tool */
import { readdirSync } from "node:fs";
import { loadEnv } from "../src/config/env.js";
import { createPrismaClient } from "../src/repositories/prisma.js";
import { createDocumentStorage, DOCUMENT_BUCKET } from "../src/services/document-storage.service.js";
import { projectRefFromDatabaseUrl, projectRefFromUrl } from "../src/utils/supabase-project.js";
import { readDataApi } from "./data-api.js";

/**
 * Checks a Supabase project without changing anything in it. Run it before and
 * after applying the migrations. It never prints keys or connection strings.
 */
let failures = 0;
let undecided = 0;
const report = (ok: boolean, message: string, fix = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${message}${!ok && fix ? `\n      ${fix}` : ""}`);
  return ok;
};
const reason = (error: unknown) => (error instanceof Error ? error.name : "unknown error");

const env = loadEnv();
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL, DATABASE_CA_CERT } = env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !DATABASE_URL) {
  console.error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL in .env first.");
  process.exit(1);
}

const project = projectRefFromUrl(SUPABASE_URL);
console.log(`\nProject: ${project ?? new URL(SUPABASE_URL).host}`);
console.log("Compare this with the address of your DEVELOPMENT project in the dashboard.\n");

report(
  project !== null && project === projectRefFromDatabaseUrl(DATABASE_URL),
  "DATABASE_URL and SUPABASE_URL point to the same project",
  "Copy both from the same project. Use the session pooler string (port 5432).",
);

try {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`);
  const { keys } = (await response.json()) as { keys: { alg?: string }[] };
  report(
    keys.some(({ alg }) => alg === "ES256" || alg === "RS256"),
    "Sign-in uses asymmetric signing keys",
    "Dashboard: Settings > JWT Keys. Migrate the legacy secret, then rotate to ES256.",
  );
} catch (error) {
  report(false, `Signing keys could not be loaded (${reason(error)})`, "Check SUPABASE_URL.");
}

const bucket = await createDocumentStorage(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  .describeBucket()
  .catch(() => null);
report(
  bucket !== null,
  `The secret key works and the "${DOCUMENT_BUCKET}" bucket exists`,
  "Check SUPABASE_SERVICE_ROLE_KEY, then create the bucket in Storage.",
);
if (bucket) report(!bucket.isPublic, "The bucket is private", "Turn off public access now.");

const dataApi = readDataApi(
  await fetch(`${SUPABASE_URL}/rest/v1/`, { headers: { apikey: SUPABASE_SERVICE_ROLE_KEY } })
    .then(async (response) => ({
      status: response.status,
      body: await response.json().catch(() => null),
    }))
    .catch(() => null),
);
const dataApiSetting = "Dashboard: Integrations > Data API > Enable Data API";
if (dataApi.isOn) {
  report(false, `The Data API is on. ${dataApi.detail}`, `Turn it off. ${dataApiSetting}.`);
} else {
  undecided += 1;
  console.log(`INCONCLUSIVE  Whether the Data API is off. ${dataApi.detail}, which does not prove it`);
  console.log(`      Look at the setting itself. ${dataApiSetting}.`);
}

const prisma = createPrismaClient(DATABASE_URL, {
  maxConnections: 1,
  caCertificate: DATABASE_CA_CERT,
  nodeEnv: env.NODE_ENV,
});
try {
  const tables = await prisma.$queryRaw<{ name: string; secured: boolean }[]>`
    SELECT relname::text AS name, relrowsecurity AS secured FROM pg_class
    WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY relname`;
  report(true, `Connected to the database, which has ${tables.length} public tables`);

  const [zone] = await prisma.$queryRaw<{ name: string }[]>`
    SELECT current_setting('TimeZone') AS name`;
  report(
    zone?.name === "UTC",
    `The database time zone is ${zone?.name ?? "unknown"}`,
    "It must be UTC, because Prisma sends times without a zone.",
  );

  const expected = readdirSync(new URL("../prisma/migrations/", import.meta.url), {
    withFileTypes: true,
  }).filter((entry) => entry.isDirectory()).length;
  if (tables.length === 0) {
    console.log("NEXT  The database is empty. The migrations can be applied after approval.");
  } else if (!tables.some(({ name }) => name === "_prisma_migrations")) {
    report(false, "The tables were not created by HireFlow", "Stop: this may be the wrong project.");
  } else {
    const [applied] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
    report(
      applied?.n === expected,
      `${applied?.n ?? 0} of ${expected} migrations are applied`,
      "Apply the remaining migrations after approval.",
    );
    const open = tables.filter(({ secured }) => !secured);
    report(
      open.length === 0,
      "Row level security is on for every table",
      `Missing on: ${open.map(({ name }) => name).join(", ")}`,
    );
    const exposed = await prisma.$queryRaw<{ name: string }[]>`
      SELECT rolname::text AS name FROM pg_roles
      WHERE rolname IN ('anon', 'authenticated') AND has_table_privilege(
        oid, 'public._prisma_migrations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')`;
    report(
      exposed.length === 0,
      "The public API roles have no access to the migration history",
      `Access is open to: ${exposed.map(({ name }) => name).join(", ")}`,
    );
    const members = await prisma.workspaceMember.count();
    console.log(`INFO  ${members} workspace member(s)`);
  }
} catch (error) {
  report(false, `The database check failed (${reason(error)})`, "Check DATABASE_URL and the password.");
} finally {
  await prisma.$disconnect();
}

console.log(
  failures > 0
    ? `\n${failures} check(s) failed.`
    : `\nNo check failed.${undecided > 0 ? ` ${undecided} could not be decided: see INCONCLUSIVE above.` : ""}`,
);
process.exitCode = failures === 0 ? 0 : 1;
