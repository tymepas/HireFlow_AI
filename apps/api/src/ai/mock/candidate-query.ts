import type { EvidenceState } from "@hireflow/shared";
import type { CandidateQueryPlan } from "../../queries/plan.js";

/** Words that carry the question, not its topic. */
const SCAFFOLDING = new Set(
  `a about all also an and any anyone applicant applicants are as at been by can candidate candidates could
  currently did do document documented documenting documents does entries entry ever evidence experience experienced
  find for from give had has have having hello help hi his her how in into is it item items job jobs know knowledge
  knows ledger ledgers list look many me mention mentioned mentioning mentions my of on or our out people person please pool
  profile profiles requirement requirements resume resumes role say says search show skill skills some tell
  that the their them there these they this to us use used uses using want was we were what when where
  which who whom whose will with work worked working would you your`.split(/\s+/),
);

const UNREAD =
  /\bun(?:processed|read)\b|(?:\b(?:not|never|yet to be|waiting to be)|n['’]t)\b.{0,20}\b(?:processed|read|analy[sz]ed)\b|\b(?:failed|could not be read)\b/i;
const CONFLICT = /\b(?:conflict\w*|contradict\w*|disagree\w*|inconsisten\w*|discrepanc\w*)\b/i;
const STATES: [RegExp, EvidenceState[]][] = [
  [/\b(?:unresolved|outstanding|incomplete|gaps?|open)\b/i, ["missing", "unclear", "partial"]],
  [/\b(?:missing|no evidence|without evidence|lack\w*)\b/i, ["missing"]],
  [/\b(?:unclear|vague|ambiguous)\b/i, ["unclear"]],
  [/\bpartial(?:ly)?\b/i, ["partial"]],
  [/\b(?:supported|approved|confirmed)\b/i, ["supported"]],
];
const INTENT =
  /\b(?:un(?:processed|read|resolved|clear)|not|yet|never|been|processed|read|analy[sz]ed|failed|conflict\w*|contradict\w*|disagree\w*|inconsisten\w*|discrepanc\w*|outstanding|incomplete|gaps?|open|missing|no|without|lack\w*|vague|ambiguous|partial(?:ly)?|supported|approved|confirmed)\b/gi;

/** Longer phrases are usually sentences that these rules cannot interpret. */
const MAX_TOPIC_WORDS = 5;

function topicsOf(question: string): string[] {
  return question
    .split(/,|;|\?|!|\band\b|\bor\b|\.(?:\s|$)/i)
    .map((part) =>
      part
        .split(/\s+/)
        .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+#]+$/gu, "").replace(/['’]s$/, ""))
        .filter((word) => word !== "" && !SCAFFOLDING.has(word.toLowerCase()))
        .join(" "),
    )
    .filter((topic) => topic !== "");
}

/**
 * Turns common question wordings into a search with fixed rules. It recognises
 * keywords, not meaning, so unusual wordings are reported as not understood.
 */
export function mockCandidateQuery(input: { question: string }): CandidateQueryPlan {
  const { question } = input;
  const match = /\bor\b/i.test(question) ? "ANY" : "ALL";
  const plan = (kind: CandidateQueryPlan["kind"], states: EvidenceState[] = []) => {
    const topics = topicsOf(kind === "TOPIC" ? question : question.replace(INTENT, " "));
    return { kind, topics: topics.slice(0, 5).map((topic) => topic.slice(0, 80)), match, states } as const;
  };

  if (UNREAD.test(question)) return { ...plan("UNREAD_RESUMES"), topics: [] };
  if (CONFLICT.test(question)) return plan("CONFLICTS");
  const states = STATES.filter(([pattern]) => pattern.test(question)).flatMap(([, list]) => list);
  if (states.length > 0) return plan("EVIDENCE_STATE", [...new Set(states)]);

  const topic = plan("TOPIC");
  const tooLong = topic.topics.some((phrase) => phrase.split(" ").length > MAX_TOPIC_WORDS);
  return topic.topics.length === 0 || tooLong ? { ...topic, kind: "NOT_UNDERSTOOD", topics: [] } : topic;
}
