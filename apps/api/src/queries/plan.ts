import { boundedText, EvidenceStateSchema } from "@hireflow/shared";
import { z } from "zod";
import { refusalFor } from "./guard.js";
import { termsOf } from "./terms.js";
import { unsupportedWords } from "./vocabulary.js";

/** More topics at once would turn a search into a shortlist by criteria. */
export const MAX_TOPICS = 3;

/**
 * The only thing a question can become: a small, fixed kind of search. There is
 * no field for SQL, names, scores, counts, an order or free text.
 */
export const CandidateQueryPlanSchema = z
  .strictObject({
    kind: z.enum([
      /** Who mentions these topics? */
      "TOPIC",
      /** Which ledger entries are in these states? */
      "EVIDENCE_STATE",
      "CONFLICTS",
      /** Processing status only. Says nothing about a candidate. */
      "UNREAD_RESUMES",
      "NOT_UNDERSTOOD",
    ]),
    /** Short phrases such as "PostgreSQL schema design". */
    topics: z.array(boundedText(80)).max(MAX_TOPICS),
    /** Whether a candidate must match all topics or any of them. */
    match: z.enum(["ALL", "ANY"]),
    states: z.array(EvidenceStateSchema).max(4),
  })
  .refine(
    ({ kind, topics, states }) =>
      states.length > 0 === (kind === "EVIDENCE_STATE") &&
      (kind !== "TOPIC" || topics.length > 0) &&
      (topics.length === 0 || ["TOPIC", "EVIDENCE_STATE", "CONFLICTS"].includes(kind)),
    { message: "The topics and states must fit the kind of search" },
  );
export type CandidateQueryPlan = z.infer<typeof CandidateQueryPlanSchema>;

/**
 * Checks a plan against the question it came from. A plan may leave nothing out of
 * the vocabulary and bring nothing in that the recruiter did not ask.
 */
export function isFaithful(
  plan: CandidateQueryPlan,
  question: string,
  vocabulary: ReadonlySet<string>,
): boolean {
  const asked = new Set(termsOf(question));
  return plan.topics.every((topic) => {
    const terms = termsOf(topic);
    return (
      terms.length > 0 &&
      // "Indian" alone is not what "Indian GST filing" asked for.
      refusalFor(topic) === null &&
      unsupportedWords(topic, vocabulary).length === 0 &&
      terms.every((term) => asked.has(term))
    );
  });
}
