/* eslint-disable no-console -- a command-line tool */
import { runReviewCheck } from "./review-check.js";
import { signInToNamedProject } from "./session.js";
import { connectToNamedProject } from "./target.js";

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
const project = process.argv[2];
const prisma = connectToNamedProject(project);
const session = await signInToNamedProject(project);
const failures = await runReviewCheck({ prisma, ...session, log: (line) => console.log(line) });
await prisma.$disconnect();
await session.signOut();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
