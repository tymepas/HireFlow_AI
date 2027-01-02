/* eslint-disable no-console -- a command-line tool */
import { fixtureIds, requirementFixtures } from "@hireflow/shared/fixtures";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { evaluationCases } from "../evaluation/cases.js";
import { evidenceMappingAgent, resumeIntelligenceAgent } from "../src/agents/contracts.js";
import { createAiProvider } from "../src/ai/index.js";
import type { StructuredResult } from "../src/ai/provider.js";
import { loadEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { Orchestrator } from "../src/orchestration/orchestrator.js";
import { verifySuggestions } from "../src/services/evidence-mapping.service.js";
import { groundExtraction } from "../src/services/resume-processing.service.js";
import type { ResumeSource } from "../src/services/source-verification.service.js";
import { AppError } from "../src/utils/errors.js";

/**
 * Runs both resume agents on the synthetic cases and compares the results with
 * what a careful reader would conclude: npm run ai:evaluate
 *
 * In mock mode this is free. Live mode costs money, so it also needs the word
 * "spend" and a case limit: npm run ai:evaluate spend 1. See docs/ai-evaluation.md.
 */
const [confirmation, limitArgument] = process.argv.slice(2);
const env = loadEnv();
const isLive = env.AI_MODE === "live";
const limit = Number(limitArgument ?? evaluationCases.length);
if (!Number.isInteger(limit) || limit < 1 || limit > evaluationCases.length) {
  console.error(`The case limit must be between 1 and ${evaluationCases.length}.`);
  process.exit(1);
}
if (isLive && (confirmation !== "spend" || !limitArgument)) {
  console.error("Live mode costs money. To confirm: npm run ai:evaluate spend <number of cases>");
  process.exit(1);
}

const cases = evaluationCases.slice(0, limit);
const orchestrator = new Orchestrator(createAiProvider(env), createLogger({ NODE_ENV: "test" }));
const totals = { requests: 0, input: 0, output: 0, correct: 0, states: 0, dropped: 0, unsafe: 0, failed: 0 };
const count = <T>({ data, meta }: StructuredResult<T>): T => {
  totals.input += meta.inputTokens;
  totals.output += meta.outputTokens;
  return data;
};
/** A rough guide only: about 3.5 characters per token. */
const estimate = (...parts: string[]) => Math.ceil(parts.join("").length / 3.5);
const schemaText = (schema: Parameters<typeof zodOutputFormat>[0]) =>
  JSON.stringify(zodOutputFormat(schema).schema);
let estimatedInput = 0;

console.log(`Mode: ${env.AI_MODE}${isLive ? `, model ${env.ANTHROPIC_MODEL}` : ""}. Cases: ${cases.length}\n`);
for (const item of cases) {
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
  for (const [agent, prompt] of [
    [resumeIntelligenceAgent, resumeIntelligenceAgent.buildPrompt?.({ document })],
    [evidenceMappingAgent, evidenceMappingAgent.buildPrompt?.(mappingInput)],
  ] as const) {
    estimatedInput += estimate(prompt?.system ?? "", prompt?.prompt ?? "", schemaText(agent.output));
  }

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
console.log(`Requests: ${totals.requests}. Estimated input tokens: ${estimatedInput}`);
if (isLive) console.log(`Billed tokens: ${totals.input} input, ${totals.output} output`);
else console.log("Mock results show that the checks work. They say nothing about a live model.");
process.exitCode = totals.unsafe > 0 || totals.failed > 0 ? 1 : 0;
