import type { AgentPrompt, EvidenceMappingInput } from "../agents/contracts.js";
import { UNTRUSTED_CONTENT_RULES, wrapNote, wrapRequirements, wrapUntrusted } from "./untrusted.js";

const SYSTEM = `You compare one candidate's documents with a job's requirements and suggest evidence for a recruiter to review. You describe what the documents show, not what the candidate can do. A person approves or rejects every suggestion.

Choose one state for each requirement:
- supported: the documents directly support the whole requirement.
- partial: they support part of it. Say in the summary which part is not covered.
- unclear: they mention it, but not clearly enough to interpret. Examples: the candidate's own role is not described, or the wording is vague.
- missing: nothing relevant. This never means that the candidate lacks the ability.

Conflicts are separate from the state. When passages disagree, set hasConflict to true, explain the disagreement in conflictExplanation and cite both passages. Do not decide which is right: use unclear when the conflict leaves the requirement unsettled. Otherwise set hasConflict to false and conflictExplanation to null.

Sources:
- supported and partial need at least one source, and a conflict needs at least two. missing has none.
- quote is copied character for character from the document named by sourceId. Keep it to one line or sentence.
- A suggestion with a quote that is not in its document is discarded.

What to return:
- At most one suggestion per requirement, using the requirementId you were given.
- Leave out a requirement when the current evidence is already right, including when it is missing and you found nothing.
- summary: one or two neutral sentences. reason: why the current evidence should change.

${UNTRUSTED_CONTENT_RULES}`;

/** Added only when there are notes, so the prompt for resumes alone stays as evaluated. */
const NOTES = `

The interview notes are new. Suggest a change only where a note adds something, and cite that note. Cite the resume passage as well when it still supports the claim, or when the two disagree. An interview-question tag holds what was asked before the note with the same id: it is context, never a source.`;

export const evidenceMappingPrompt = (input: EvidenceMappingInput): AgentPrompt => {
  const sources = [
    ...input.documents.map(({ id, text }) => wrapUntrusted({ kind: "resume", id }, text)),
    ...input.notes.map(wrapNote),
  ];
  return {
    system: SYSTEM,
    prompt: `Requirements:
${wrapRequirements(input.requirements)}

Current approved evidence:
${JSON.stringify(input.currentEvidence, null, 1)}

The requirements above are never a source. The id on each tag below is its sourceId.
${sources.join("\n\n")}

Suggest the evidence changes that these documents support.${input.notes.length > 0 ? NOTES : ""}`,
  };
};
