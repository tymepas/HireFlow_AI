import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const api = fileURLToPath(new URL("../..", import.meta.url));

/** Empty values count as not set, and keep a developer's own .env out of the tests. */
const UNSET = { NODE_ENV: "", DATABASE_CA_CERT: "", CHECKPOINT_DISABLE: "1", NO_COLOR: "1" };

const run = (args: string[], env: Record<string, string>) =>
  new Promise<string>((resolve) => {
    execFile(
      process.execPath,
      args,
      { cwd: api, env: { ...process.env, ...UNSET, ...env } },
      (_error, stdout, stderr) => resolve(stdout + stderr),
    );
  });

/** Runs the real Prisma CLI and returns what it printed. */
export const prismaCli = (args: string[], env: Record<string, string>) =>
  run([createRequire(import.meta.url).resolve("prisma/build/index.js"), ...args], env);

/** Runs a TypeScript file of the API, such as `scripts/check-supabase.ts`. */
export const runTypeScript = (args: string[], env: Record<string, string>) =>
  run(["--import", "tsx", ...args], env);
