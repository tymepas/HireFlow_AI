/* eslint-disable no-console -- a command-line tool */
import { runQueryCheck } from "./query-check.js";
import { signInToNamedProject } from "./session.js";
import { connectToNamedProject } from "./target.js";

/**
 * Tests candidate pool questions on a development project, through the running API:
 *
 *   npm run supabase:verify-queries <project-ref> <workspace-slug>
 *
 * You sign in at a prompt. It uses the candidates that are already there, and adds
 * nothing except audit events.
 */
const [project, workspaceSlug = ""] = process.argv.slice(2);
const prisma = connectToNamedProject(project);
const session = await signInToNamedProject(project);
let failures = 1;
try {
  const log = (line: string) => console.log(line);
  failures = await runQueryCheck({ ...session, prisma, workspaceSlug, log });
} catch (error) {
  // Library messages can include connection details, so only our own are shown.
  const ours = error instanceof Error && error.constructor === Error;
  console.log(`FAIL  Stopped early: ${ours ? error.message : "unexpected error"}`);
}
await prisma.$disconnect();
await session.signOut();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
