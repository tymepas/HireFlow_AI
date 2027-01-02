import { setImmediate as nextTurn } from "node:timers/promises";
import {
  EVIDENCE_STATE_INFO,
  type CandidateFinding,
  type CandidateQueryRequest,
  type CandidateQueryResponse,
  type SourcePassage,
  type SourceReference,
} from "@hireflow/shared";
import { candidateQueryAgent } from "../agents/contracts.js";
import { isSameMeaning } from "../ai/mock/skills.js";
import { readStandings, readStatements, type Standing, type Statement } from "../ai/mock/statements.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Orchestrator } from "../orchestration/orchestrator.js";
import { hideContacts, withoutContacts } from "../queries/contact.js";
import { isInstruction, refusalFor, type RefusalReason } from "../queries/guard.js";
import { isFaithful, type CandidateQueryPlan } from "../queries/plan.js";
import { mentions, termsAt, termsOf } from "../queries/terms.js";
import { unsupportedWords, vocabularyFor } from "../queries/vocabulary.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import {
  findRequirementTexts,
  loadCandidatePool,
  type CandidatePool,
  type PoolCandidate,
} from "../repositories/candidate-query.repository.js";
import { findJobWithRequirements } from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { loadReferences } from "./evidence-mapper.js";
import { groundInResume, type ResumeSource } from "./source-verification.service.js";

/** Enough for the prototype, and it bounds memory. The answer says when it applies. */
const MAX_CANDIDATES = 200;
const MAX_MATCHES = 50;
const MAX_PASSAGES = 3;

type Match = CandidateQueryResponse["matches"][number];
type Answer = Pick<CandidateQueryResponse, "outcome" | "answer" | "matches" | "limitations">;

const REFUSALS: Record<RefusalReason, string> = {
  RANKING:
    "HireFlow does not rank, score or compare candidates. It can show what each one has documented, so that you can judge for yourself.",
  DECISION:
    "Hiring decisions are yours. HireFlow does not suggest who to interview, hire or reject. It can show the evidence behind each requirement.",
  SENSITIVE:
    "HireFlow does not search for or infer personal characteristics such as age, gender, religion, nationality, family or health. It can show evidence for the job's requirements.",
};

const count = (number: number, one: string, many = `${one}s`) =>
  `${number} ${number === 1 ? one : many}`;
const list = (items: string[], word: "and" | "or") =>
  items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1) ?? ""}`;

/**
 * Answers a question about the candidate pool. The question only ever becomes a
 * CandidateQueryPlan. Everything after that is a read-only lookup, and every word
 * of the answer comes from this file or from stored, source-backed evidence.
 */
export async function queryCandidates(
  { prisma, orchestrator }: { prisma: PrismaClient; orchestrator: Orchestrator },
  context: AuditContext,
  { question, jobId }: CandidateQueryRequest,
): Promise<CandidateQueryResponse> {
  const { workspaceId, requestId } = context;
  const job = jobId ? await findJobWithRequirements(prisma, workspaceId, jobId) : null;
  if (jobId && !job) throw new AppError("NOT_FOUND", "Job not found");

  const requirements = await findRequirementTexts(prisma, workspaceId, jobId);
  const vocabulary = vocabularyFor(requirements.flatMap((item) => [item.label, item.description]));

  // Each step can only stop the question. Nothing is searched until all have passed.
  let plan: CandidateQueryPlan | null = null;
  let interpretedBy: CandidateQueryResponse["interpretedBy"] = "RULES";
  const refusal = refusalFor(question);
  const unsupported = unsupportedWords(question, vocabulary);
  if (!refusal && !isInstruction(question) && unsupported.length === 0) {
    const result = await orchestrator.run(candidateQueryAgent, { question }, { requestId });
    if (result.meta.mode === "live") interpretedBy = "MODEL";
    if (result.data.kind !== "NOT_UNDERSTOOD" && isFaithful(result.data, question, vocabulary)) {
      plan = result.data;
    }
  }

  const answer: Answer = refusal
    ? { outcome: "DECLINED", answer: REFUSALS[refusal], matches: [], limitations: [] }
    : plan
      ? await search(
          prisma,
          workspaceId,
          await loadCandidatePool(
            prisma,
            workspaceId,
            jobId,
            plan.kind === "UNREAD_RESUMES"
              ? { take: MAX_MATCHES, onlyUnread: true }
              : { take: MAX_CANDIDATES, onlyUnread: false },
          ),
          plan,
        )
      : notUnderstood(unsupported);

  // The question itself is not recorded, because it may contain personal data.
  await recordAudit(prisma, context, {
    action: "CANDIDATES_QUERIED",
    entityType: jobId ? "JOB" : "CANDIDATE",
    entityId: jobId,
    summary: `Candidate pool question: ${answer.outcome.toLowerCase().replaceAll("_", " ")}, ${count(answer.matches.length, "match", "matches")}`,
  });

  return {
    ...answer,
    suggestedQuestions: answer.outcome === "ANSWERED" ? [] : suggestions(requirements.map(({ label }) => label), vocabulary),
    interpretedBy,
  };
}

/** Says which words stopped the question, so that it can be asked again without them. */
function notUnderstood(unsupported: string[]): Answer {
  const named = unsupported.slice(0, 3).map((word) => `“${word.slice(0, 40)}”`);
  return {
    outcome: "NOT_UNDERSTOOD",
    answer:
      named.length > 0
        ? `Nothing was searched, because HireFlow cannot use ${list(named, "or")}. It searches for this job's requirements and common skills, conflicting or unresolved evidence, and unread resumes.`
        : "Nothing was searched, because this question could not be turned into one. Ask about one thing at a time, such as a skill or a requirement.",
    matches: [],
    limitations: [],
  };
}

/** Only questions that will be answered. A requirement can contain words that are declined. */
const suggestions = (labels: string[], vocabulary: ReadonlySet<string>) => [
  ...[...new Set(labels)]
    .map((label) => `Which candidates mention ${label}?`)
    .filter(
      (question) =>
        question.length <= 300 &&
        refusalFor(question) === null &&
        unsupportedWords(question, vocabulary).length === 0,
    )
    .slice(0, 2),
  "Which requirements have unresolved evidence?",
  "Which evidence items have conflicts?",
  "Which resumes have not been processed?",
];

/** What one candidate's documents have on the question. */
interface Found {
  findings: CandidateFinding[];
  /** Some topic is only mentioned to say that the candidate has not done it. */
  isDenied: boolean;
}

async function search(
  prisma: PrismaClient,
  workspaceId: string,
  pool: CandidatePool,
  plan: CandidateQueryPlan,
): Promise<Answer> {
  if (pool.total === 0) {
    return {
      outcome: "NO_MATCHES",
      answer: "There are no candidates here yet, so there is nothing to search.",
      matches: [],
      limitations: [],
    };
  }

  const found: Match[] = [];
  let denied = 0;
  if (plan.kind === "UNREAD_RESUMES") {
    found.push(...pool.candidates.map((candidate) => toMatch(candidate, [notRead(candidate)])));
  } else {
    const read = pool.candidates.filter(({ status }) => status === "READY");
    const references = await loadReferences(
      prisma,
      workspaceId,
      read.flatMap(({ ledgers }) => ledgers.flatMap(({ items }) => items)),
    );
    for (const candidate of read) {
      const { findings, isDenied } =
        plan.kind === "TOPIC"
          ? findTopics(candidate, plan, references)
          : { findings: findLedgerEntries(candidate, plan, references), isDenied: false };
      if (findings.length > 0) found.push(toMatch(candidate, findings));
      else if (isDenied) denied += 1;
      // Long resumes take a while. Other requests get their turn after each candidate.
      await nextTurn();
    }
  }
  const collator = new Intl.Collator("en", { sensitivity: "base" });
  const all = found.sort(
    (a, b) =>
      collator.compare(a.displayName, b.displayName) || a.candidateId.localeCompare(b.candidateId),
  );

  return {
    outcome: all.length > 0 ? "ANSWERED" : "NO_MATCHES",
    answer: describe(plan, all, pool, denied),
    matches: all.slice(0, MAX_MATCHES),
    limitations: limitationsOf(plan, pool, all, denied),
  };
}

const toMatch = ({ id, displayName }: PoolCandidate, findings: CandidateFinding[]): Match => ({
  candidateId: id,
  displayName,
  findings,
});

const notRead = ({ status }: PoolCandidate): CandidateFinding => ({
  basis: "NOT_READ",
  requirement: null,
  state: null,
  hasConflict: false,
  text:
    status === "FAILED"
      ? "The resume could not be read. Nothing is known about its contents."
      : "The resume has not been read yet. Nothing is known about its contents.",
  sources: [],
});

const toPassage = (reference: SourceReference): SourcePassage => {
  const { id: _id, workspaceId: _w, candidateId: _c, requirementId: _r, createdAt: _t, ...rest } =
    reference;
  return rest;
};

/** The longest part of a cited passage without contact details. It is still a real quote. */
function withoutContactDetails(source: SourcePassage): SourcePassage {
  const parts = withoutContacts(source.passage).sort((a, b) => b.length - a.length);
  return { ...source, passage: parts[0] ?? "[contact details removed]" };
}

type PoolLedger = PoolCandidate["ledgers"][number];

/** An approved ledger entry, in the words a person approved. */
function fromLedger(
  { job }: PoolLedger,
  item: PoolLedger["items"][number],
  references: Map<string, SourceReference>,
): CandidateFinding {
  return {
    basis: "APPROVED_LEDGER",
    requirement: { ...item.requirement, jobId: job.id, jobTitle: job.title },
    state: item.state,
    hasConflict: item.hasConflict,
    text: hideContacts(
      item.conflictExplanation
        ? `${item.summary} Sources disagree: ${item.conflictExplanation}`
        : item.summary,
    ).slice(0, 2_000),
    sources: item.sourceReferenceIds.map((id) => {
      const reference = references.get(id);
      if (!reference) throw new Error("A cited source reference could not be loaded");
      return withoutContactDetails(toPassage(reference));
    }),
  };
}

function findLedgerEntries(
  candidate: PoolCandidate,
  plan: CandidateQueryPlan,
  references: Map<string, SourceReference>,
): CandidateFinding[] {
  const entries = candidate.ledgers.flatMap((ledger) =>
    ledger.items
      .filter((item) =>
        plan.kind === "CONFLICTS" ? item.hasConflict : plan.states.includes(item.state),
      )
      .map((item) => fromLedger(ledger, item, references)),
  );
  if (plan.topics.length === 0) return entries;
  const perTopic = plan.topics.map((topic) =>
    entries.filter(({ requirement }) => mentions(requirement?.label ?? "", topic)),
  );
  return combine(plan, perTopic);
}

/** "A and B" needs something for both. "A or B" needs something for one of them. */
function combine({ match }: CandidateQueryPlan, perTopic: CandidateFinding[][]): CandidateFinding[] {
  const isMatch =
    match === "ANY"
      ? perTopic.some((findings) => findings.length > 0)
      : perTopic.every((findings) => findings.length > 0);
  if (!isMatch) return [];
  // One entry can match two topics.
  const unique = new Map(perTopic.flat().map((finding) => [JSON.stringify(finding), finding]));
  return [...unique.values()];
}

const WEIGHT: Record<Standing, number> = { CLEAR: 0, LIMITED: 1, LEARNING: 2, DENIED: 3 };

/**
 * What a statement says about a topic, or null when it does not mention it. All
 * words of the topic must be there. The least certain one counts, because "designed
 * APIs, no Kafka" is not about Kafka APIs.
 */
function standingOf(
  statement: Statement,
  topic: string,
): { standing: Standing; at: number } | null {
  const present = termsAt(statement.text);
  let result: { standing: Standing; at: number } | null = null;
  for (const wanted of termsOf(topic)) {
    const [best] = present
      .filter(({ term, word, at }) => term === wanted && (word !== term || isSameMeaning(term, statement, at)))
      .map(({ at }) => ({ standing: statement.standingAt(at), at }))
      .sort((a, b) => WEIGHT[a.standing] - WEIGHT[b.standing]);
    if (!best) return null;
    if (!result || WEIGHT[best.standing] > WEIGHT[result.standing]) result = best;
  }
  return result;
}

const fromPassage = ({ passage, section }: SourcePassage): Statement => ({
  text: passage,
  section: section?.toLowerCase() ?? "",
  standingAt: readStandings(passage),
  quoteAt: () => passage,
});

/** An unclear entry whose own sources say that the candidate has not done this. */
const isDenial = ({ state, sources }: CandidateFinding, topic: string) => {
  const standings = sources.flatMap((source) => standingOf(fromPassage(source), topic) ?? []);
  return (
    state === "unclear" &&
    standings.length > 0 &&
    standings.every(({ standing }) => standing === "DENIED")
  );
};

const LIMITED = "only as something the candidate is learning or has limited experience with";

function findTopics(
  candidate: PoolCandidate,
  plan: CandidateQueryPlan,
  references: Map<string, SourceReference>,
): Found {
  // Each resume is read closely at most once, and only when it has the words at all.
  const resumes = candidate.documents
    .filter(({ extractedText }) => plan.topics.some((topic) => mentions(extractedText ?? "", topic)))
    .map(({ id, extractedText, mimeType }) => ({
      source: { id, text: extractedText ?? "", mimeType: mimeType as ResumeSource["mimeType"] },
      statements: readStatements(extractedText ?? ""),
    }));
  // A match is a claim about a document, so an entry without a source is not one.
  const entries = candidate.ledgers.flatMap((ledger) =>
    ledger.items
      .filter((item) => item.state !== "missing" && item.sourceReferenceIds.length > 0)
      .map((item) => fromLedger(ledger, item, references)),
  );

  let isDenied = false;
  const perTopic = plan.topics.map((topic) => {
    // An entry about the topic beats one that only cites a passage mentioning it.
    const aboutTopic = entries.filter(({ requirement }) => mentions(requirement?.label ?? "", topic));
    const related =
      aboutTopic.length > 0
        ? aboutTopic
        : entries.filter(({ sources }) =>
            sources.some((source) => {
              const found = standingOf(fromPassage(source), topic);
              return found !== null && found.standing !== "DENIED";
            }),
          );
    const approved = related.filter((entry) => !isDenial(entry, topic));
    const shown = new Set(approved.flatMap(({ sources }) => sources.map(({ passage }) => passage)));
    const inResume = findInResumes(resumes, topic, shown);
    isDenied ||= approved.length < related.length || inResume.isDenied;
    const { clear, limited } = inResume;
    const sources = clear.length > 0 ? clear : limited;
    if (sources.length === 0) return approved;
    const claimed: CandidateFinding = {
      basis: "RESUME",
      requirement: null,
      state: null,
      hasConflict: false,
      text: `The resume mentions ${topic}${clear.length > 0 ? "" : `, but ${LIMITED}`}.`,
      sources,
    };
    return [...approved, claimed];
  });
  return { findings: combine(plan, perTopic), isDenied };
}

/** Lines of the stored resumes, each checked and located like any other source. */
function findInResumes(
  resumes: { source: ResumeSource; statements: Statement[] }[],
  topic: string,
  shown: ReadonlySet<string>,
) {
  const clear: SourcePassage[] = [];
  const limited: SourcePassage[] = [];
  /** A repeated line or quote adds nothing, so it is skipped before any real work. */
  const read = new Set<string>();
  const quoted = new Set<string>();
  let isDenied = false;
  for (const { source, statements } of resumes) {
    for (const statement of statements) {
      // Enough to show. Reading on would only cost time.
      if (clear.length >= MAX_PASSAGES) return { clear, limited, isDenied };
      if (read.has(statement.text)) continue;
      const found = standingOf(statement, topic);
      // Only when it cannot change: the same words can also be in a list of skills
      // that the candidate does not have.
      if (!found || found.standing === "CLEAR") read.add(statement.text);
      if (!found) continue;
      if (found.standing === "DENIED") {
        isDenied = true;
        continue;
      }
      const passages = found.standing === "CLEAR" ? clear : limited;
      if (passages.length >= MAX_PASSAGES) continue;
      // In a very long paragraph, the words of a topic can be far apart.
      const near = statement.quoteAt(found.at);
      const quote = withoutContacts(mentions(near, topic) ? near : statement.text).find((part) =>
        mentions(part, topic),
      );
      if (!quote || quoted.has(quote)) continue;
      quoted.add(quote);
      const passage = groundInResume(quote, source);
      if (passage && !shown.has(passage.passage)) passages.push(passage);
    }
  }
  return { clear, limited, isDenied };
}

/** True only for the candidates that were loaded, so it says when that was not everyone. */
function describe(
  plan: CandidateQueryPlan,
  matches: Match[],
  pool: CandidatePool,
  denied: number,
): string {
  const text = describeMatches(plan, matches, pool.unread, denied);
  return plan.kind !== "UNREAD_RESUMES" && pool.total > pool.candidates.length
    ? `Only the first ${pool.candidates.length} of ${pool.total} candidates by name were searched. ${text}`
    : text;
}

function describeMatches(
  plan: CandidateQueryPlan,
  matches: Match[],
  unread: number,
  denied: number,
): string {
  const people = count(matches.length, "candidate");
  const topics = list(plan.topics, plan.match === "ANY" ? "or" : "and");
  const about = topics ? ` about ${topics}` : "";
  const entries = count(
    matches.reduce((sum, { findings }) => sum + findings.length, 0),
    "ledger entry",
    "ledger entries",
  );
  const have = matches.length === 1 ? "has" : "have";
  const states = list(
    plan.states.map((state) => EVIDENCE_STATE_INFO[state].label.toLowerCase()),
    "or",
  );

  switch (plan.kind) {
    case "UNREAD_RESUMES":
      return unread > 0
        ? `${count(unread, "candidate")} ${unread === 1 ? "has" : "have"} a resume that has not been read.`
        : "Every resume here has been read.";
    case "CONFLICTS":
      return matches.length > 0
        ? `${people} ${have} ${entries}${about} with conflicting sources.`
        : `No approved ledger entry${about} has conflicting sources.`;
    case "EVIDENCE_STATE":
      return matches.length > 0
        ? `${people} ${have} ${entries}${about} in the state ${states}.`
        : `No ledger entry${about} is in the state ${states}.`;
    default:
      return matches.length > 0
        ? `${people} ${matches.length === 1 ? "matches" : "match"} ${topics}.`
        : `Nothing in the resumes that were read, or in approved evidence, ${denied > 0 ? "documents experience with" : "mentions"} ${topics}.`;
  }
}

function limitationsOf(
  plan: CandidateQueryPlan,
  pool: CandidatePool,
  matches: Match[],
  denied: number,
): string[] {
  if (plan.kind === "UNREAD_RESUMES") {
    return pool.unread > matches.length
      ? [`Only the first ${matches.length} of ${pool.unread} by name are shown.`]
      : [];
  }
  const limitations: string[] = [];
  const findings = matches.flatMap((match) => match.findings);

  if (findings.some(({ basis }) => basis === "RESUME")) {
    limitations.push("Resume statements are the candidate's own claims. Nobody has reviewed them.");
  }
  if (plan.kind === "TOPIC") {
    limitations.push("No mention does not mean that a candidate lacks the ability.");
    if (findings.some(({ state, text }) => state === "unclear" || state === "partial" || text.includes(LIMITED))) {
      limitations.push("Some matches are partial, unclear or limited. Such a match does not show that the candidate has the ability.");
    }
  } else if (findings.some(({ state }) => state === "missing")) {
    limitations.push(EVIDENCE_STATE_INFO.missing.meaning);
  }
  if (findings.some(({ state, sources }) => state === "unclear" && sources.length === 0)) {
    limitations.push("An entry without a source passage is only a status. It says nothing about what the candidate has done.");
  }
  if (denied > 0) {
    limitations.push(
      `${count(denied, "candidate is", "candidates are")} not shown, because their documents mention this only to say that they have not done it.`,
    );
  }
  if (pool.unread > 0) {
    limitations.push(`${count(pool.unread, "resume")} could not be searched, because ${pool.unread === 1 ? "it has" : "they have"} not been read.`);
  }
  if (pool.suggestions > 0) {
    const conflicts =
      plan.kind === "CONFLICTS" && pool.suggestedConflicts > 0
        ? ` ${count(pool.suggestedConflicts, "of them reports a conflict", "of them report a conflict")}.`
        : "";
    limitations.push(
      `${count(pool.suggestions, "suggestion is", "suggestions are")} waiting for review and ${pool.suggestions === 1 ? "is" : "are"} not included here as evidence.${conflicts}`,
    );
  }
  if (pool.total > pool.candidates.length) {
    limitations.push(`Only the first ${pool.candidates.length} candidates by name were searched.`);
  }
  if (matches.length > MAX_MATCHES) {
    limitations.push(`Only the first ${MAX_MATCHES} matches by name are shown.`);
  }
  return limitations;
}
