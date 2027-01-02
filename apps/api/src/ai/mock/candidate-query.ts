import { hasUnclearSlash, spellOutOperators } from "../../queries/operators.js";
import { MAX_TOPICS, type CandidateQueryPlan } from "../../queries/plan.js";
import { isScaffolding, readStatus, wordsOf } from "../../queries/vocabulary.js";

/** Longer phrases are usually sentences that these rules cannot interpret. */
const MAX_TOPIC_WORDS = 5;

const NOT_UNDERSTOOD: CandidateQueryPlan = {
  kind: "NOT_UNDERSTOOD",
  topics: [],
  match: "ALL",
  states: [],
};

/** "Any of A, B and C" says how the topics belong together. "Any of the candidates" does not. */
const ANY_OF =
  /\bany of (?!(?:(?:the|these|those|our|my|your)\s+)*(?:candidates|applicants|people|them|profiles|resumes)\b)/i;
const VERB = "mention(?:s|ed|ing)?|know(?:s|ing)?|us(?:e|es|ed|ing)|work(?:s|ed|ing)?|documents?|documenting";
/** A second thing that is said about somebody: "... and mentions X", "... and has X". */
const SECOND_CLAIM = new RegExp(
  String.raw`(?:\b(?:and|or)|,)\s+(?:(?:who|that|which|also)\s+)*(?:${VERB}|has|have|had|is|are|was|were|with)\b`,
  "i",
);

/**
 * The topics, and whether all of them or any of them are wanted. Null when that
 * cannot be told: "A and B or C" and "A, B" have two meanings, and "A? B?" is two
 * questions.
 */
function topicsOf(question: string): Pick<CandidateQueryPlan, "topics" | "match"> | null {
  const topics: string[] = [];
  const joined = new Set<string>();
  let between: string[] = [];
  // The separators are kept, because they say how the topics belong together.
  for (const part of question.split(/(,|;|\?|!|\band\b|\bor\b|\.(?=\s|$))/i)) {
    if (/^(?:[,;?!.]|and|or)$/i.test(part)) {
      between.push(part.toLowerCase());
      continue;
    }
    const topic = wordsOf(part)
      .filter((word) => !isScaffolding(word))
      .join(" ");
    if (topic === "") continue;
    if (topics.length > 0) for (const separator of between) joined.add(separator);
    topics.push(topic);
    between = [];
  }
  const isOneQuestion = ![";", "?", "!", "."].some((separator) => joined.has(separator));
  if (!isOneQuestion) return null;
  const [and, or] = [joined.has("and"), joined.has("or")];
  const anyOf = ANY_OF.exec(question);
  if (anyOf) {
    // It covers one list. Topics before it, or another claim after it, are something else.
    const isWholeList = topicsOf(question.slice(0, anyOf.index))?.topics.length === 0;
    return isWholeList && !SECOND_CLAIM.test(question.slice(anyOf.index)) ? { topics, match: "ANY" } : null;
  }
  const wantsAll = /\b(?:both|all of)\b/i.test(question);
  const wantsOne = /\beither\b/i.test(question);
  if ((and && or) || (wantsAll && or) || (wantsOne && and)) return null;
  // A list with commas only does not say whether all of it is wanted.
  if (joined.has(",") && !and && !or && !wantsAll) return null;
  return { topics, match: or ? "ANY" : "ALL" };
}

/**
 * Whether a status is about every topic of the question. In "Who mentions A and has
 * no approved evidence for B?" it is about B only, and a search has no way to say so.
 */
function isAboutAllTopics({ before, after, rest }: ReturnType<typeof readStatus>): boolean {
  const hasTopic = (text: string) => topicsOf(text)?.topics.length !== 0;
  return (
    !(hasTopic(before) && hasTopic(after)) &&
    !SECOND_CLAIM.test(rest) &&
    !new RegExp(String.raw`\b(?:${VERB})\b`, "i").test(rest)
  );
}

/**
 * Turns common question wordings into a search with fixed rules. It recognises
 * keywords, not meaning. Whatever it cannot place makes the whole question
 * "not understood", rather than being dropped.
 */
export function mockCandidateQuery(input: { question: string }): CandidateQueryPlan {
  const question = spellOutOperators(input.question);
  const status = readStatus(question);
  const found = topicsOf(status.rest);
  // Two statuses, or two kinds of question at once, would need two answers.
  if (!found || status.isUnclear || hasUnclearSlash(question)) return NOT_UNDERSTOOD;
  const hasStatus = status.isConflict || status.states.length > 0;
  if (hasStatus && !isAboutAllTopics(status)) return NOT_UNDERSTOOD;
  const { topics, match } = found;
  const tooLong = topics.some(
    (topic) => topic.length > 80 || topic.split(" ").length > MAX_TOPIC_WORDS,
  );
  if (tooLong || topics.length > MAX_TOPICS) return NOT_UNDERSTOOD;
  if (status.isUnread) {
    return topics.length > 0
      ? NOT_UNDERSTOOD
      : { kind: "UNREAD_RESUMES", topics: [], match: "ALL", states: [] };
  }
  if (status.isConflict) return { kind: "CONFLICTS", topics, match, states: [] };
  if (status.states.length > 0) return { kind: "EVIDENCE_STATE", topics, match, states: status.states };
  return topics.length > 0 ? { kind: "TOPIC", topics, match, states: [] } : NOT_UNDERSTOOD;
}
