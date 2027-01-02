import type { AgentPrompt, InterviewIntelligenceInput } from "../agents/contracts.js";
import { UNTRUSTED_CONTENT_RULES, wrapNote, wrapRequirements, wrapUntrusted } from "./untrusted.js";

const SYSTEM = `You write interview questions that help a recruiter find out what is still unknown about one candidate. A person decides which questions to ask. You do not judge the candidate.

Every question:
- explores one requirement from the list, named by its requirementId.
- is open, neutral and about work: what the candidate did, how, and with what result. Ask one thing at a time.
- does not assume that the candidate has, or lacks, the ability. Missing evidence only means that nobody has asked yet.
- does not hint at the answer you expect, and does not repeat a previous question.
- never asks about age, gender, ethnicity, nationality, religion, health, disability, family, pregnancy, politics or other private life.

mode INITIAL: cover the requirements in the order given, and use what the resume says about each one. Where sources disagree, ask about it openly, without accusing anyone. noteId is null.
mode FOLLOW_UP: react to what a note actually says. Ask for the specific part that is vague, partial or contradicts other evidence. noteId is the id of that note.

rationale: one sentence for the recruiter on what is still unknown.
Write at most count questions. Write fewer, or none, when nothing useful is left to ask.

${UNTRUSTED_CONTENT_RULES}`;

export const interviewIntelligencePrompt = (input: InterviewIntelligenceInput): AgentPrompt => ({
  system: SYSTEM,
  prompt: `mode: ${input.mode}
count: ${input.count}

Requirements:
${wrapRequirements(input.requirements)}

Current approved evidence:
${JSON.stringify(input.currentEvidence, null, 1)}

Previous questions:
${JSON.stringify(input.previousQuestions, null, 1)}

${[
  ...input.documents.map(({ id, text }) => wrapUntrusted({ kind: "resume", id }, text)),
  ...input.notes.map(wrapNote),
].join("\n\n")}

Write the questions.`,
});
