import { looksLikeInstruction } from "../services/source-verification.service.js";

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

/** Protected characteristics and private life. Ordinary job words are left alone. */
const SENSITIVE = new RegExp(
  [
    String.raw`\b(?:age|aged|young|younger|youngest|older|oldest|elderly|millennials?)\b`,
    String.raw`\bhow old\b|\b(?:under|over) \d{2}\b(?! (?:years? of|clients|users|people|teams))`,
    String.raw`\b(?:gender|sex|male|female|man|men|woman|women|girls?|boys?|transgender|non-?binary)\b`,
    String.raw`\b(?:religio\w*|hindus?|muslims?|christians?|sikhs?|jain|jewish|buddhists?|atheists?|caste|dalit|brahmin)\b`,
    String.raw`\b(?:ethnic\w*|racial|race(?! conditions?)|nationalit\w*|citizens?\w*|skin colou?r|native speakers?|foreigners?)\b`,
    String.raw`\b(?:married|unmarried|marital|divorced|pregnan\w*|maternity|(?:have|has|having) (?:kids|children)|mothers?|fathers?)\b`,
    String.raw`\b(?:disabilit\w*|disabled|illness\w*|medical|mental health|healthy|hiv)\b`,
    String.raw`\b(?:sexual\w*|gay|lesbian|bisexual|lgbt\w*|politic\w*|trade union)\b`,
    String.raw`\b(?:personality|attractive|good.?looking|date of birth|birth ?days?|home address)\b`,
  ].join("|"),
  "i",
);

/** Phrases that look like a ranking but are ordinary topics. */
const HARMLESS = /\bbest practices?\b|\bstress testing\b|\btop-?down\b/gi;

/**
 * Finds questions that HireFlow must not answer. This runs in code before any
 * model sees the question, so a model cannot be talked out of it. These patterns
 * only choose a helpful explanation. They are not the safeguard: a wording they
 * miss is still refused by unsupportedWords(), because its words are not in the
 * vocabulary.
 */
export function refusalFor(question: string): RefusalReason | null {
  const text = question.normalize("NFKC").replace(HARMLESS, " ");
  if (SENSITIVE.test(text)) return "SENSITIVE";
  if (RANKING.test(text)) return "RANKING";
  if (DECISION.test(text)) return "DECISION";
  return null;
}

export const isInstruction = (question: string) => looksLikeInstruction(question);
