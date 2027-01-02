/* eslint-disable no-console -- a command-line tool */
import { runInterviewCheck } from "./interview-check.js";
import { signInToNamedProject } from "./session.js";
import { connectToNamedProject } from "./target.js";

/**
 * Tests an interview from questions to a report on a development project, through the running API:
 *
 *   npm run supabase:verify-interviews <project-ref> <workspace-slug>
 *
 * You sign in at a prompt. It adds one interview to a synthetic candidate, approves one
 * suggestion as you, and keeps the records. Running it again changes nothing.
 */
const [project, workspaceSlug = ""] = process.argv.slice(2);
const prisma = connectToNamedProject(project);
const session = await signInToNamedProject(project);
let failures = 1;
try {
  const log = (line: string) => console.log(line);
  failures = await runInterviewCheck({ ...session, prisma, workspaceSlug, log });
} catch (error) {
  // Library messages can include connection details, so only our own are shown.
  const ours = error instanceof Error && error.constructor === Error;
  console.log(`FAIL  Stopped early: ${ours ? error.message : "unexpected error"}`);
}
await prisma.$disconnect();
await session.signOut();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
