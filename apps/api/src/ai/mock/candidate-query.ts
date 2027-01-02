import type { EvidenceState } from "@hireflow/shared";
import { MAX_TOPICS, type CandidateQueryPlan } from "../../queries/plan.js";
import {
  CONFLICT,
  isScaffolding,
  STATE_WORDS,
  UNREAD,
  withoutStatus,
  wordsOf,
} from "../../queries/vocabulary.js";

const STATES: [RegExp, EvidenceState[]][] = [
  [STATE_WORDS.unresolved, ["missing", "unclear", "partial"]],
  [STATE_WORDS.missing, ["missing"]],
  [STATE_WORDS.unclear, ["unclear"]],
  [STATE_WORDS.partial, ["partial"]],
  [STATE_WORDS.supported, ["supported"]],
];

/** Longer phrases are usually sentences that these rules cannot interpret. */
const MAX_TOPIC_WORDS = 5;

const topicsOf = (question: string): string[] =>
  withoutStatus(question)
    .split(/,|;|\?|!|\band\b|\bor\b|\.(?:\s|$)/i)
    .map((part) =>
      wordsOf(part)
        .filter((word) => !isScaffolding(word))
        .join(" "),
    )
    .filter((topic) => topic !== "");

/**
 * Turns common question wordings into a search with fixed rules. It recognises
 * keywords, not meaning. Whatever it cannot place makes the whole question
 * "not understood", rather than being dropped.
 */
export function mockCandidateQuery(input: { question: string }): CandidateQueryPlan {
  const { question } = input;
  const topics = topicsOf(question);
  const match = /\bor\b/i.test(question) ? "ANY" : "ALL";
  const notUnderstood: CandidateQueryPlan = {
    kind: "NOT_UNDERSTOOD",
    topics: [],
    match: "ALL",
    states: [],
  };
  const states = [
    ...new Set(
      STATES.filter(([pattern]) => pattern.test(question)).flatMap(([, members]) => members),
    ),
  ];
  const isUnread = UNREAD.test(question);
  const isConflict = CONFLICT.test(question);

  // Two kinds of question at once would need two answers.
  const kinds = [isUnread, isConflict, states.length > 0].filter(Boolean).length;
  const tooLong = topics.some((topic) => topic.length > 80 || topic.split(" ").length > MAX_TOPIC_WORDS);
  if (kinds > 1 || tooLong || topics.length > MAX_TOPICS) return notUnderstood;
  if (isUnread) {
    return topics.length > 0
      ? notUnderstood
      : { kind: "UNREAD_RESUMES", topics: [], match: "ALL", states: [] };
  }
  if (isConflict) return { kind: "CONFLICTS", topics, match, states: [] };
  if (states.length > 0) return { kind: "EVIDENCE_STATE", topics, match, states };
  return topics.length > 0 ? { kind: "TOPIC", topics, match, states: [] } : notUnderstood;
}
