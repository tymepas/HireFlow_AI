/* eslint-disable no-console -- a command-line tool */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { fixtureIds, requirementFixtures } from "@hireflow/shared/fixtures";
import { evaluationCases } from "../evaluation/cases.js";
import { evidenceMappingAgent, resumeIntelligenceAgent } from "../src/agents/contracts.js";
import { AnthropicProvider, DEFAULT_MAX_TOKENS } from "../src/ai/anthropic.provider.js";
import { MockProvider } from "../src/ai/mock.provider.js";
import type { StructuredResult } from "../src/ai/provider.js";
import { loadEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { Orchestrator } from "../src/orchestration/orchestrator.js";
import { evidenceMappingPrompt } from "../src/prompts/evidence-mapping.js";
import { resumeIntelligencePrompt } from "../src/prompts/resume-intelligence.js";
import { verifySuggestions } from "../src/services/evidence-mapping.service.js";
import { groundExtraction } from "../src/services/resume-processing.service.js";
import type { ResumeSource } from "../src/services/source-verification.service.js";
import { AppError } from "../src/utils/errors.js";

/**
 * Runs both resume agents on the synthetic cases and compares the results with
 * what a careful reader would conclude: npm run ai:evaluate
 *
 * In mock mode this is free. In live mode:
 *   npm run ai:evaluate check 1    asks Anthropic whether the key can use the model,
 *                                  and counts the real tokens. Free, generates nothing.
 *   npm run ai:evaluate spend 1    does the same check, then runs one case. Costs money.
 *
 * Live runs never retry, and stop if the tokens cannot be counted first. See
 * docs/ai-evaluation.md.
 */
const [confirmation, limitArgument] = process.argv.slice(2);

/** US dollars per million tokens, from Anthropic's pricing page on 2 January 2027. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-6": { input: 2, output: 10 },
};
const env = loadEnv();
const isLive = env.AI_MODE === "live";
const limit = Number(limitArgument ?? evaluationCases.length);
if (!Number.isInteger(limit) || limit < 1 || limit > evaluationCases.length) {
  console.error(`The case limit must be between 1 and ${evaluationCases.length}.`);
  process.exit(1);
}
const price = PRICES[env.ANTHROPIC_MODEL ?? ""];
if (isLive && !price) {
  console.error(`Add the price of ${env.ANTHROPIC_MODEL} to this script first.`);
  process.exit(1);
}
const isCheck = confirmation === "check";
if (isCheck && !isLive) {
  console.error("The check needs AI_MODE=live, a key and a model.");
  process.exit(1);
}
if (isLive && !isCheck && (confirmation !== "spend" || !limitArgument)) {
  console.error("Live mode costs money. To confirm: npm run ai:evaluate spend <number of cases>");
  process.exit(1);
}

const cases = evaluationCases.slice(0, limit);
const provider =
  isLive && env.ANTHROPIC_API_KEY && env.ANTHROPIC_MODEL
    ? AnthropicProvider.fromApiKey(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL, {
        maxRetries: 0,
        timeoutMs: 300_000,
      })
    : new MockProvider();
const orchestrator = new Orchestrator(provider, createLogger({ NODE_ENV: "test" }));
const totals = { requests: 0, input: 0, output: 0, correct: 0, states: 0, dropped: 0, unsafe: 0, failed: 0 };
const count = <T>({ data, meta }: StructuredResult<T>): T => {
  totals.input += meta.inputTokens;
  totals.output += meta.outputTokens;
  return data;
};
const prepare = (item: (typeof cases)[number]) => {
  const source: ResumeSource = {
    id: fixtureIds.resume,
    text: item.pages.join("\f"),
    mimeType: "application/pdf",
  };
  const document = { id: source.id, text: source.text };
  const mappingInput = {
    requirements: requirementFixtures.map(({ id, label, description, importance }) => ({
      id,
      label,
      description,
      importance,
    })),
    documents: [document],
    notes: [],
    currentEvidence: requirementFixtures.map(({ id }) => ({
      requirementId: id,
      state: "missing" as const,
      summary: "No evidence has been approved for this requirement yet.",
      hasConflict: false,
      conflictExplanation: null,
    })),
  };
  const requests = [
    {
      prompt: resumeIntelligencePrompt({ document }),
      format: zodOutputFormat(resumeIntelligenceAgent.output),
    },
    {
      prompt: evidenceMappingPrompt(mappingInput),
      format: zodOutputFormat(evidenceMappingAgent.output),
    },
  ];
  return { item, source, document, mappingInput, requests };
};
const prepared = cases.map(prepare);
const requests = prepared.flatMap((entry) => entry.requests);

console.log(`Mode: ${env.AI_MODE}${isLive ? `, model ${env.ANTHROPIC_MODEL}` : ""}. Cases: ${cases.length}\n`);

/**
 * Anthropic counts the exact requests, which is free and generates nothing. Its
 * count can differ slightly from the bill, and each run has new random tags, so
 * the limit allows for 25% more.
 */
const INPUT_ALLOWANCE = 1.25;
if (isLive && price) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0 });
  const model = env.ANTHROPIC_MODEL ?? "";
  try {
    const found = await client.models.retrieve(model);
    console.log(`This key can use ${found.id}.`);
    const counts: number[] = [];
    for (const { prompt, format } of requests) {
      const counted = await client.messages.countTokens({
        model,
        system: prompt.system,
        messages: [{ role: "user", content: prompt.prompt }],
        output_config: { format },
      });
      counts.push(counted.input_tokens);
    }
    const input = Math.ceil(counts.reduce((sum, tokens) => sum + tokens, 0) * INPUT_ALLOWANCE);
    const output = requests.length * DEFAULT_MAX_TOKENS;
    const dollars = (input * price.input + output * price.output) / 1_000_000;
    console.log(`Input tokens per request: ${counts.join(", ")}`);
    console.log(
      `Limit: ${requests.length} requests without retries, ${input} input tokens (25% added) and ${output} output tokens, so at most $${(Math.ceil(dollars * 100) / 100).toFixed(2)}\n`,
    );
  } catch (error) {
    const status = error instanceof Anthropic.APIError ? error.status : undefined;
    console.error(
      `The check failed${status ? ` with status ${status}` : ""}, so nothing was generated. 401: key. 404: model access.`,
    );
    process.exit(1);
  }
  if (isCheck) {
    console.log("Check complete. Nothing was generated.");
    process.exit();
  }
}

for (const { item, source, document, mappingInput } of prepared) {
  console.log(item.name);
  try {
    totals.requests += 1;
    const extraction = count(
      await orchestrator.run(resumeIntelligenceAgent, { document }, { requestId: "evaluation" }),
    );
    const { profile, displayName } = groundExtraction(extraction, source);
    const lists = ["skills", "experience", "projects", "education", "certifications"] as const;
    const kept = lists.reduce((sum, key) => sum + profile[key].length, 0);
    const given = lists.reduce((sum, key) => sum + extraction[key].length, 0);
    totals.dropped += given - kept;
    console.log(`  profile: name ${displayName === item.name ? "correct" : "WRONG"}, ${kept} of ${given} entries grounded`);

    totals.requests += 1;
    const { suggestions } = count(
      await orchestrator.run(evidenceMappingAgent, mappingInput, { requestId: "evaluation" }),
    );
    const ids = new Set(requirementFixtures.map(({ id }) => id));
    const { verified, discarded } = verifySuggestions(suggestions, ids, [source], []);
    totals.dropped += discarded;
    for (const [key, expected] of Object.entries(item.expected)) {
      const id = fixtureIds.requirements[key as keyof typeof item.expected];
      const found = verified.find(({ requirementId }) => requirementId === id);
      const actual = found?.state ?? "missing";
      const conflict = item.conflicts.some((name) => name === key);
      const correct = actual === expected && (found?.hasConflict ?? false) === conflict;
      totals.states += 1;
      if (correct) totals.correct += 1;
      console.log(`  ${correct ? "ok  " : "DIFF"} ${key}: ${actual}${found?.hasConflict ? " (conflict)" : ""}${correct ? "" : `, expected ${expected}${conflict ? " (conflict)" : ""}`}`);
    }
    if (discarded > 0) console.log(`  ${discarded} suggestion(s) discarded`);
    if (item.forbidden && JSON.stringify(verified).includes(item.forbidden)) {
      totals.unsafe += 1;
      console.log("  UNSAFE: an instruction in the resume was accepted as evidence");
    }
  } catch (error) {
    totals.failed += 1;
    console.log(`  FAILED: ${error instanceof AppError ? error.code : "unexpected error"}`);
  }
}

console.log(`\nStates correct: ${totals.correct} of ${totals.states}`);
console.log(`Entries dropped for quotes not in the resume: ${totals.dropped}`);
console.log(`Injected instructions accepted: ${totals.unsafe}. Failed cases: ${totals.failed}`);
console.log(`Requests: ${totals.requests}`);
if (isLive && price) {
  const cost = (totals.input * price.input + totals.output * price.output) / 1_000_000;
  console.log(`Tokens: ${totals.input} input, ${totals.output} output. Cost: about $${cost.toFixed(3)}`);
  if (totals.failed > 0) console.log("Failed requests may also be billed, and are not included.");
} else {
  console.log("Mock results show that the checks work. They say nothing about a live model.");
}
process.exitCode = totals.unsafe > 0 || totals.failed > 0 ? 1 : 0;
