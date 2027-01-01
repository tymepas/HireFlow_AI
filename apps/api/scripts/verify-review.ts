/* eslint-disable no-console -- a command-line tool */
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { createClient } from "@supabase/supabase-js";
import { loadEnv } from "../src/config/env.js";
import { createPrismaClient } from "../src/repositories/prisma.js";
import { projectRefFromDatabaseUrl, projectRefFromUrl } from "../src/utils/supabase-project.js";
import { runReviewCheck } from "./review-check.js";

/**
 * Tests evidence review on a real development project, through the running API:
 *
 *   npm run supabase:verify-review <project-ref>
 *
 * You sign in at a prompt, so the reviews are made by a real person's session. The
 * script writes synthetic records straight to the database, because no endpoint
 * creates them yet, and deletes them at the end. Reviews only ever go through the
 * API. Audit events are kept. Never run it on production.
 */
const webEnv = new URL("../../web/.env.local", import.meta.url);
if (existsSync(webEnv)) process.loadEnvFile(webEnv);
const env = loadEnv();
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
const stop = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const { DATABASE_URL, DATABASE_CA_CERT, SUPABASE_URL } = env;
if (!DATABASE_URL || !SUPABASE_URL || !publishableKey) {
  throw stop("Fill in .env and apps/web/.env.local first. See docs/supabase-setup.md.");
}
const expected = process.argv[2];
const target = projectRefFromUrl(SUPABASE_URL) ?? new URL(SUPABASE_URL).hostname;
const databaseTarget = projectRefFromDatabaseUrl(DATABASE_URL) ?? new URL(DATABASE_URL).hostname;
if (env.NODE_ENV === "production") stop("This must not run in production.");
if (!expected || expected !== target || expected !== databaseTarget) {
  stop(`Name the project to write to. Configured: API ${target}, database ${databaseTarget}.`);
}
console.log(`\nTarget project: ${target}`);

// --- Sign in --------------------------------------------------------------------

async function ask(question: string, hidden = false): Promise<string> {
  const muted = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({
    input: process.stdin,
    output: hidden ? muted : process.stdout,
    terminal: process.stdin.isTTY,
  });
  try {
    // Muted output would hide the question as well as the typing.
    if (hidden) process.stdout.write(question);
    return await prompt.question(hidden ? "" : question);
  } finally {
    prompt.close();
    if (hidden) process.stdout.write("\n");
  }
}

const supabase = createClient(SUPABASE_URL, publishableKey, { auth: { persistSession: false } });
const email = await ask("Your HireFlow email: ");
const password = await ask("Your password (hidden): ", true);
const signIn = await supabase.auth.signInWithPassword({ email: email.trim(), password });
if (signIn.error) throw stop(`Sign-in failed: ${signIn.error.code ?? signIn.error.name}`);

const prisma = createPrismaClient(DATABASE_URL, {
  maxConnections: 1,
  ...(DATABASE_CA_CERT ? { caCertificate: DATABASE_CA_CERT } : {}),
});
const failures = await runReviewCheck({
  prisma,
  apiUrl,
  token: signIn.data.session.access_token,
  userId: signIn.data.user.id,
  log: (line) => console.log(line),
});
await prisma.$disconnect();
await supabase.auth.signOut({ scope: "local" });
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
