import type { InterviewIntelligenceInput, QuestionSuggestion } from "../../agents/contracts.js";
import { mockEvidenceMapping, readAnswer, sentencesAbout } from "./evidence-mapping.js";

type Requirement = InterviewIntelligenceInput["requirements"][number];

const quoted = (text: string) => {
  const trimmed = text.replace(/[.!?]+$/, "");
  return `"${trimmed.length > 200 ? `${trimmed.slice(0, 197)}\u2026` : trimmed}"`;
};

function initialQuestion(
  requirement: Requirement,
  { currentEvidence, documents }: InterviewIntelligenceInput,
): Pick<QuestionSuggestion, "text" | "rationale"> {
  const { label } = requirement;
  const current = currentEvidence.find((item) => item.requirementId === requirement.id);
  // What the resume claims, whether or not anyone has reviewed it.
  const [claim] = mockEvidenceMapping({
    requirements: [requirement],
    documents,
    notes: [],
    currentEvidence: [],
  }).suggestions;
  const quote = claim?.sources[0]?.quote;

  if (current?.hasConflict || (claim?.hasConflict && current?.state !== "supported")) {
    return {
      text: `Could you walk me through your experience with this, with rough dates: ${label}?`,
      rationale: current?.conflictExplanation ?? claim?.conflictExplanation ?? "The sources disagree.",
    };
  }
  if (current?.state === "supported") {
    return {
      text: `Tell me about the hardest problem you have solved in this area: ${label}. What did you do yourself?`,
      rationale: "The approved evidence supports this. The question asks for more depth.",
    };
  }
  if (quote) {
    return {
      text: `Your resume says ${quoted(quote)}. What did you do yourself, and how did it turn out?`,
      rationale:
        current && current.state !== "missing"
          ? `The approved evidence is ${current.state}: ${current.summary}`
          : `The resume mentions ${label}, but no evidence has been approved yet.`,
    };
  }
  return {
    text: `Have you done any work that involved ${label}? If so, what were you responsible for?`,
    rationale: `The resume does not mention ${label}. That does not mean the candidate lacks it.`,
  };
}

const FOLLOW_UPS = {
  DENIED: {
    ask: (said: string, label: string) =>
      `You said ${said}. What is the closest work you have done to ${label}, and what was your part in it?`,
    why: "The candidate has not done exactly this. Related work is still unknown.",
  },
  VAGUE: {
    ask: (said: string) => `You said ${said}. Which parts did you do yourself, and which did others do?`,
    why: "The note does not make the candidate's own part clear.",
  },
  CLEAR: {
    ask: (said: string) =>
      `You said ${said}. What went wrong along the way, and how did you find the cause?`,
    why: "The note says what was done, but not how problems were handled.",
  },
};

function followUp(input: InterviewIntelligenceInput, note: InterviewIntelligenceInput["notes"][number]) {
  // The requirement that was asked about, or else the first one the note mentions.
  const asked = input.requirements.filter(({ id }) => id === note.requirementId);
  for (const requirement of [...asked, ...input.requirements]) {
    const sentence = sentencesAbout(requirement, note)[0]?.line.text;
    if (!sentence) continue;
    const { ask, why } = FOLLOW_UPS[readAnswer(sentence)];
    return {
      requirementId: requirement.id,
      noteId: note.id,
      text: ask(quoted(sentence), requirement.label),
      rationale: why,
    };
  }
  return null;
}

/**
 * A rule-based stand-in for the Interview Intelligence agent. Its questions depend
 * on the real gaps, resume and notes, but they come from a few fixed patterns and
 * say nothing about the quality of a live model.
 */
export function mockInterviewIntelligence(input: InterviewIntelligenceInput): {
  questions: QuestionSuggestion[];
} {
  const questions =
    input.mode === "INITIAL"
      ? input.requirements.map((requirement) => ({
          requirementId: requirement.id,
          noteId: null,
          ...initialQuestion(requirement, input),
        }))
      : input.notes.flatMap((note) => followUp(input, note) ?? []);
  return {
    questions: questions
      .filter(({ text }) => !input.previousQuestions.includes(text))
      .slice(0, input.count),
  };
}
