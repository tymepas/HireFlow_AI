/* eslint-disable no-console -- shared by command-line tools */
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { createClient } from "@supabase/supabase-js";
import { loadEnv } from "../src/config/env.js";
import { projectRefFromUrl } from "../src/utils/supabase-project.js";

const stop = (message: string): never => {
  console.error(message);
  process.exit(1);
};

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

/**
 * Signs in a real person at a prompt. The password is hidden, and nothing is
 * stored. `expected` must name the configured project.
 */
export async function signInToNamedProject(expected: string | undefined) {
  const webEnv = new URL("../../web/.env.local", import.meta.url);
  if (existsSync(webEnv)) process.loadEnvFile(webEnv);
  const { NODE_ENV, SUPABASE_URL } = loadEnv();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!SUPABASE_URL || !publishableKey) {
    throw stop("Fill in .env and apps/web/.env.local first. See docs/supabase-setup.md.");
  }
  const target = projectRefFromUrl(SUPABASE_URL) ?? new URL(SUPABASE_URL).hostname;
  if (NODE_ENV === "production" || expected !== target) {
    stop(`Name the development project to use. Configured: ${target}.`);
  }
  console.log(`\nTarget project: ${target}`);

  const supabase = createClient(SUPABASE_URL, publishableKey, { auth: { persistSession: false } });
  const email = await ask("Your HireFlow email: ");
  const password = await ask("Your password (hidden): ", true);
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw stop(`Sign-in failed: ${error.code ?? error.name}`);
  return {
    apiUrl: process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000",
    supabaseUrl: SUPABASE_URL,
    publishableKey,
    token: data.session.access_token,
    userId: data.user.id,
    signOut: () => supabase.auth.signOut({ scope: "local" }),
  };
}
