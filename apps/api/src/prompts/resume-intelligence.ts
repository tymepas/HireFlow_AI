import type { AgentPrompt } from "../agents/contracts.js";
import { UNTRUSTED_CONTENT_RULES, wrapUntrusted } from "./untrusted.js";

const SYSTEM = `You extract structured facts from one resume for a recruiter. You record what the resume says and nothing else.

Rules for quotes:
- Every entry needs at least one quote that supports it, copied character for character from the resume.
- Keep quotes short: one line or sentence. Never join text from different places into one quote.
- An entry whose quote is not in the resume is discarded.

Rules for content:
- Leave out anything the resume does not state. Use null for a missing value. Never guess a date, employer, level or skill.
- Write dates as they appear. Do not calculate durations.
- skills: only skills the resume names. Do not add related skills.
- experience: jobs and internships. projects: work listed as a project rather than a job.
- summary: one or two neutral sentences about what the resume says. No praise and no judgement of suitability.
- headline: the professional title or tagline the resume gives, or null.
- Do not describe personality or suitability.

${UNTRUSTED_CONTENT_RULES}`;

export const resumeIntelligencePrompt = (input: {
  document: { id: string; text: string };
}): AgentPrompt => ({
  system: SYSTEM,
  prompt: `${wrapUntrusted({ kind: "resume", id: input.document.id }, input.document.text)}

Extract the structured profile from this resume.`,
});
