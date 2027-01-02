import {
  EVIDENCE_STATE_INFO,
  type CandidateFinding,
  type CandidateQueryRequest,
  type CandidateQueryResponse,
  type SourcePassage,
  type SourceReference,
} from "@hireflow/shared";
import { candidateQueryAgent } from "../agents/contracts.js";
import { isHeading } from "../documents/locate.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Orchestrator } from "../orchestration/orchestrator.js";
import { isInstruction, refusalFor, type RefusalReason } from "../queries/guard.js";
import { isFaithful, type CandidateQueryPlan } from "../queries/plan.js";
import { mentions } from "../queries/terms.js";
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
          await loadCandidatePool(prisma, workspaceId, jobId, MAX_CANDIDATES + 1),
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
    suggestedQuestions: answer.outcome === "ANSWERED" ? [] : suggestions(requirements.map(({ label }) => label)),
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

const suggestions = (labels: string[]) => [
  ...[...new Set(labels)].slice(0, 2).map((label) => `Which candidates mention ${label}?`),
  "Which requirements have unresolved evidence?",
  "Which evidence items have conflicts?",
  "Which resumes have not been processed?",
];

async function search(
  prisma: PrismaClient,
  workspaceId: string,
  pool: CandidatePool,
  plan: CandidateQueryPlan,
): Promise<Answer> {
  const candidates = pool.candidates.slice(0, MAX_CANDIDATES);
  if (candidates.length === 0) {
    return {
      outcome: "NO_MATCHES",
      answer: "There are no candidates here yet, so there is nothing to search.",
      matches: [],
      limitations: [],
    };
  }

  const unread = candidates.filter(({ status }) => status !== "READY");
  const read = candidates.filter(({ status }) => status === "READY");
  const references = await loadReferences(
    prisma,
    workspaceId,
    read.flatMap(({ ledgers }) => ledgers.flatMap(({ items }) => items)),
  );

  const found =
    plan.kind === "UNREAD_RESUMES"
      ? unread.map((candidate) => toMatch(candidate, [notRead(candidate)]))
      : read.map((candidate) =>
          toMatch(
            candidate,
            plan.kind === "TOPIC"
              ? findTopics(candidate, plan, references)
              : findLedgerEntries(candidate, plan, references),
          ),
        );
  const collator = new Intl.Collator("en", { sensitivity: "base" });
  const all = found
    .filter(({ findings }) => findings.length > 0)
    .sort(
      (a, b) =>
        collator.compare(a.displayName, b.displayName) || a.candidateId.localeCompare(b.candidateId),
    );
  const matches = all.slice(0, MAX_MATCHES);

  return {
    outcome: matches.length > 0 ? "ANSWERED" : "NO_MATCHES",
    answer: describe(plan, all),
    matches,
    limitations: limitationsOf(plan, pool, { unread: unread.length, matches: all }),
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
    text: item.conflictExplanation
      ? `${item.summary} Sources disagree: ${item.conflictExplanation}`.slice(0, 2_000)
      : item.summary,
    sources: item.sourceReferenceIds.map((id) => {
      const reference = references.get(id);
      if (!reference) throw new Error("A cited source reference could not be loaded");
      return toPassage(reference);
    }),
  };
}

function findLedgerEntries(
  candidate: PoolCandidate,
  plan: CandidateQueryPlan,
  references: Map<string, SourceReference>,
): CandidateFinding[] {
  return candidate.ledgers.flatMap((ledger) =>
    ledger.items
      .filter((item) =>
        plan.kind === "CONFLICTS" ? item.hasConflict : plan.states.includes(item.state),
      )
      .filter(
        (item) =>
          plan.topics.length === 0 ||
          plan.topics.some((topic) => mentions(item.requirement.label, topic)),
      )
      .map((item) => fromLedger(ledger, item, references)),
  );
}

/** Contact details are on the candidate's own page. An answer never repeats them. */
const CONTACT = /\S+@\S+|(?:\+?\d[\s()-]*){8,}/;

function findTopics(
  candidate: PoolCandidate,
  plan: CandidateQueryPlan,
  references: Map<string, SourceReference>,
): CandidateFinding[] {
  const perTopic = plan.topics.map((topic) => {
    const entries = candidate.ledgers.flatMap((ledger) =>
      ledger.items
        .filter((item) => item.state !== "missing")
        .map((item) => fromLedger(ledger, item, references)),
    );
    // An entry about the topic beats one that only cites a passage mentioning it.
    const aboutTopic = entries.filter(({ requirement }) => mentions(requirement?.label ?? "", topic));
    const approved =
      aboutTopic.length > 0
        ? aboutTopic
        : entries.filter(({ sources }) => sources.some(({ passage }) => mentions(passage, topic)));
    const shown = new Set(approved.flatMap(({ sources }) => sources.map(({ passage }) => passage)));
    const passages = candidate.documents
      .flatMap((document) => findInResume(document, topic))
      .filter(({ passage }) => !shown.has(passage))
      .slice(0, MAX_PASSAGES);
    const claimed: CandidateFinding[] =
      passages.length === 0
        ? []
        : [
            {
              basis: "RESUME",
              requirement: null,
              state: null,
              hasConflict: false,
              text: `The resume mentions ${topic}.`,
              sources: passages,
            },
          ];
    return [...approved, ...claimed];
  });

  const isMatch =
    plan.match === "ANY"
      ? perTopic.some((findings) => findings.length > 0)
      : perTopic.length > 0 && perTopic.every((findings) => findings.length > 0);
  if (!isMatch) return [];
  // One entry can match two topics.
  const unique = new Map(perTopic.flat().map((finding) => [JSON.stringify(finding), finding]));
  return [...unique.values()];
}

/** Lines of the stored resume, each checked and located like any other source. */
function findInResume(
  document: PoolCandidate["documents"][number],
  topic: string,
): SourcePassage[] {
  const source: ResumeSource = {
    id: document.id,
    text: document.extractedText ?? "",
    mimeType: document.mimeType as ResumeSource["mimeType"],
  };
  const passages = source.text
    .split(/[\n\f]/)
    .map((line) => line.trim().replace(/^[-*\u2022\u25cf]\s*/, ""))
    .filter((line) => !isHeading(line) && !CONTACT.test(line) && mentions(line, topic))
    .flatMap((line) => groundInResume(line.slice(0, 2_000), source) ?? []);
  return [...new Map(passages.map((passage) => [passage.passage, passage])).values()];
}

function describe(plan: CandidateQueryPlan, matches: Match[]): string {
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
      return matches.length > 0
        ? `${people} ${have} a resume that has not been read.`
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
        : `Nothing in the resumes that were read, or in approved evidence, mentions ${topics}.`;
  }
}

function limitationsOf(
  plan: CandidateQueryPlan,
  pool: CandidatePool,
  { unread, matches }: { unread: number; matches: Match[] },
): string[] {
  if (plan.kind === "UNREAD_RESUMES") return [];
  const limitations: string[] = [];
  const findings = matches.flatMap((match) => match.findings);

  if (findings.some(({ basis }) => basis === "RESUME")) {
    limitations.push("Resume statements are the candidate's own claims. Nobody has reviewed them.");
  }
  if (plan.kind === "TOPIC") {
    limitations.push("No mention does not mean that a candidate lacks the ability.");
  } else if (findings.some(({ state }) => state === "missing")) {
    limitations.push(EVIDENCE_STATE_INFO.missing.meaning);
  }
  if (unread > 0) {
    limitations.push(`${count(unread, "resume")} could not be searched, because ${unread === 1 ? "it has" : "they have"} not been read.`);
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
  if (pool.candidates.length > MAX_CANDIDATES) {
    limitations.push(`Only the first ${MAX_CANDIDATES} candidates by name were searched.`);
  }
  if (matches.length > MAX_MATCHES) {
    limitations.push(`Only the first ${MAX_MATCHES} matches by name are shown.`);
  }
  return limitations;
}
