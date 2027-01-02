import { boundedText, EvidenceStateSchema } from "@hireflow/shared";
import { z } from "zod";

/**
 * The only thing a question can become: a small, fixed kind of search. There is
 * no field for SQL, names, scores or free text to show the recruiter.
 */
export const CandidateQueryPlanSchema = z.strictObject({
  kind: z.enum([
    /** Who mentions these topics? */
    "TOPIC",
    /** Which ledger entries are in these states? */
    "EVIDENCE_STATE",
    "CONFLICTS",
    "UNREAD_RESUMES",
    "NOT_UNDERSTOOD",
  ]),
  /** Short phrases such as "PostgreSQL schema design". Narrow the other kinds too. */
  topics: z.array(boundedText(80)).max(5),
  /** Whether a candidate must match all topics or any of them. */
  match: z.enum(["ALL", "ANY"]),
  states: z.array(EvidenceStateSchema).max(4),
});
export type CandidateQueryPlan = z.infer<typeof CandidateQueryPlanSchema>;
