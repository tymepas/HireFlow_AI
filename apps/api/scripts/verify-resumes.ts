/* eslint-disable no-console -- a command-line tool */
import { loadEnv } from "../src/config/env.js";
import { createDocumentStorage } from "../src/services/document-storage.service.js";
import { runResumeCheck } from "./resume-check.js";
import { signInToNamedProject } from "./session.js";
import { connectToNamedProject } from "./target.js";

/**
 * Tests the resume workflow on a real development project, through the running API:
 *
 *   npm run supabase:verify-resumes <project-ref> <workspace-slug>
 *
 * Run npm run demo:job first. You sign in at a prompt. It adds three synthetic
 * candidates and keeps them. It deletes nothing. Never run it on production.
 */
const [project, workspaceSlug = ""] = process.argv.slice(2);
const prisma = connectToNamedProject(project);
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = loadEnv();
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Fill in .env first. See docs/supabase-setup.md.");
  process.exit(1);
}
const session = await signInToNamedProject(project);
let failures = 1;
try {
  failures = await runResumeCheck({
    ...session,
    prisma,
    storage: createDocumentStorage(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY),
    workspaceSlug,
    log: (line) => console.log(line),
  });
} catch (error) {
  // Library messages can include connection details, so only our own are shown.
  const ours = error instanceof Error && error.constructor === Error;
  console.log(`FAIL  Stopped early: ${ours ? error.message : "unexpected error"}`);
}
await prisma.$disconnect();
await session.signOut();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
