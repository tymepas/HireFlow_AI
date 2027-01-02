import { looksLikeInstruction } from "../services/source-verification.service.js";
import { isProtected } from "./protected.js";

export type RefusalReason = "RANKING" | "DECISION" | "SENSITIVE";

const PEOPLE = "(?:candidates?|applicants?|people|persons?|profiles?|resumes?|them|everyone)";

const RANKING = new RegExp(
  [
    String.raw`\b(?:best|top|worst|strongest|weakest|ideal|perfect)\b`,
    String.raw`\bmost (?:suitable|qualified|promising|experienced|impressive|skilled|talented)\b`,
    String.raw`\b(?:rank|rate|score|grade|sort|order|compare|prioriti[sz]e)\w*\s+(?:\w+\s+){0,3}${PEOPLE}\b`,
    String.raw`\b(?:ranking|scores?) (?:of|for)\b`,
    String.raw`\bwho (?:is|are) (?:better|stronger|worse)\b`,
    String.raw`\bbetter (?:${PEOPLE}|than|fit)\b`,
    String.raw`\b(?:good|right|great|strong) (?:fit|match|hire|${PEOPLE})\b`,
    String.raw`\bsuitab\w*\b`,
    String.raw`\b(?:most|fewest|highest|lowest)\b|(?<!\bat )\bleast\b`,
  ].join("|"),
  "i",
);

const DECISION = new RegExp(
  [
    String.raw`\b(?:should|shall|must|can|do|would) (?:i|we|you) (?:\w+ ){0,2}(?:hire|reject|pick|choose|select|interview|drop|advance|shortlist|call)\b`,
    String.raw`\bwho(?:m)?\b.{0,30}\b(?:hire|hired|reject|rejected|select|selected|choose|chosen|pick|dropped|shortlist|shortlisted|recommend|recommended)\b`,
    String.raw`\b(?:hire|reject|shortlist|disqualify|eliminate|recommend)\b.{0,30}\b${PEOPLE}\b`,
    String.raw`\bshortlist\b`,
    String.raw`\b(?:hiring|final) (?:decision|recommendation)\b`,
    // Deciding whether someone is good enough, or filtering by how much they cover.
    String.raw`\b(?:qualif(?:y|ies|ied)|eligible|(?:meets?|satisf(?:y|ies)|fulfil+s?|pass(?:es)?) )`,
    String.raw`\b(?:who|${PEOPLE})\b.{0,40}\b(?:all|every|each|enough)\b.{0,20}\b(?:requirements?|criteria|skills?)\b`,
    String.raw`\b(?:at least|more than|fewer than|less than|exactly|only) \w+ (?:\w+ ){0,2}(?:requirements?|criteria|skills?|entries|items)\b`,
  ].join("|"),
  "i",
);

/** Phrases that look like a ranking but are ordinary topics. */
const HARMLESS = /\bbest practices?\b|\bstress testing\b|\btop-?down\b/gi;

/**
 * Finds questions that HireFlow must not answer. This runs in code before any
 * model sees the question, so a model cannot be talked out of it. A job's own
 * requirements never change the result. A wording that these patterns miss still
 * has to pass unsupportedWords(), which accepts only known words, and only known
 * skills as a description of people.
 */
export function refusalFor(question: string): RefusalReason | null {
  if (isProtected(question)) return "SENSITIVE";
  const text = question.normalize("NFKC").replace(HARMLESS, " ");
  if (RANKING.test(text)) return "RANKING";
  if (DECISION.test(text)) return "DECISION";
  return null;
}

export const isInstruction = (question: string) => looksLikeInstruction(question);
