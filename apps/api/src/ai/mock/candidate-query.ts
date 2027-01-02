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

/**
 * The topics, and whether all of them or any of them are wanted. Null when that
 * cannot be told: "A and B or C" has two meanings, and "A? B?" is two questions.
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
  if (!isOneQuestion || (joined.has("and") && joined.has("or"))) return null;
  return { topics, match: joined.has("or") ? "ANY" : "ALL" };
}

/**
 * Turns common question wordings into a search with fixed rules. It recognises
 * keywords, not meaning. Whatever it cannot place makes the whole question
 * "not understood", rather than being dropped.
 */
export function mockCandidateQuery(input: { question: string }): CandidateQueryPlan {
  const status = readStatus(input.question);
  const found = topicsOf(status.rest);
  // Two statuses, or two kinds of question at once, would need two answers.
  if (!found || status.isUnclear) return NOT_UNDERSTOOD;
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
