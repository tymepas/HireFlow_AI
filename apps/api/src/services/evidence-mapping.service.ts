import { randomUUID } from "node:crypto";
import type {
  EvidenceLedger,
  EvidenceRevision,
  MapEvidenceResponse,
  NoteEvidenceResponse,
  SourcePassage,
} from "@hireflow/shared";
import { evidenceMappingAgent, type EvidenceSuggestion } from "../agents/contracts.js";
import { findPassage } from "../documents/locate.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { Orchestrator } from "../orchestration/orchestrator.js";
import { recordAudit, type AuditContext, type NewAuditEvent } from "../repositories/audit.repository.js";
import { lockFor, type CandidateWithDetail } from "../repositories/candidate.repository.js";
import {
  ensureLedger,
  findEvidenceHistory,
  findLedger,
  findLedgerProposals,
  type LedgerWithItems,
} from "../repositories/evidence.repository.js";
import {
  findJobWithRequirements,
  lockJobForLedger,
  type JobWithRequirements,
} from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { requireCandidate } from "./candidate.service.js";
import { loadReferences, toLedger, toProposal, toRevision } from "./evidence-mapper.js";
import {
  groundInResume,
  looksLikeInstruction,
  type ResumeSource,
} from "./source-verification.service.js";

interface Dependencies {
  prisma: PrismaClient;
  orchestrator: Orchestrator;
}

export interface VerifiedSuggestion extends Omit<EvidenceSuggestion, "sources"> {
  sources: SourcePassage[];
}

/**
 * Checks every suggestion against the real documents. A suggestion is discarded
 * as a whole when any of its quotes is not in the source it names, because its
 * summary may depend on the invented part.
 */
export function verifySuggestions(
  suggestions: EvidenceSuggestion[],
  requirementIds: ReadonlySet<string>,
  resumes: ResumeSource[],
  notes: { id: string; text: string }[],
): { verified: VerifiedSuggestion[]; discarded: number } {
  const ground = ({ sourceId, quote }: { sourceId: string; quote: string }) => {
    const resume = resumes.find(({ id }) => id === sourceId);
    if (resume) return groundInResume(quote, resume);
    const note = notes.find(({ id }) => id === sourceId);
    const found = note && findPassage(note.text, quote);
    if (!note || !found || looksLikeInstruction(found.passage)) return null;
    return {
      sourceType: "interview_note" as const,
      sourceDocumentId: null,
      interviewNoteId: note.id,
      page: null,
      section: null,
      passage: found.passage,
    };
  };

  const verified = new Map<string, VerifiedSuggestion>();
  let discarded = 0;
  for (const suggestion of suggestions) {
    const sources = suggestion.sources.map(ground);
    const real = sources.filter((source) => source !== null);
    const unique = new Set(real.map((source) => source.passage)).size === real.length;
    if (
      real.length !== sources.length ||
      // Two copies of one quote are not two sources.
      !unique ||
      !requirementIds.has(suggestion.requirementId) ||
      verified.has(suggestion.requirementId)
    ) {
      discarded += 1;
    } else {
      verified.set(suggestion.requirementId, { ...suggestion, sources: real });
    }
  }
  return { verified: [...verified.values()], discarded };
}

/** Two claims with the same key say the same thing, whatever the wording. */
const claimKey = (state: string, hasConflict: boolean, passages: string[]) =>
  JSON.stringify([state, hasConflict, [...passages].sort()]);

/** What both agents need to know about the job and the approved evidence. */
export const ledgerContext = (job: JobWithRequirements, ledger: LedgerWithItems) => ({
  requirements: job.requirements.map(({ id, label, description, importance }) => ({
    id,
    label,
    description,
    importance,
  })),
  currentEvidence: ledger.items.map((item) => ({
    requirementId: item.requirementId,
    state: item.state,
    summary: item.summary,
    hasConflict: item.hasConflict,
    conflictExplanation: item.conflictExplanation,
  })),
});

export const readableResumes = (candidate: CandidateWithDetail): ResumeSource[] =>
  candidate.documents.flatMap((document) =>
    document.status === "READY" && document.extractedText
      ? [
          {
            id: document.id,
            text: document.extractedText,
            mimeType: document.mimeType as ResumeSource["mimeType"],
          },
        ]
      : [],
  );

/**
 * Saves verified suggestions as proposals based on the ledger that the agent saw.
 * Skips one that is already approved or waiting, or that a person rejected while
 * the evidence has not changed since.
 */
async function saveSuggestions(
  prisma: PrismaClient,
  context: AuditContext,
  ledger: LedgerWithItems,
  verified: VerifiedSuggestion[],
  origin: "RESUME_MAPPING" | "INTERVIEW_UPDATE",
): Promise<void> {
  const { workspaceId } = context;
  const { id: ledgerId, version, candidateId } = ledger;
  const baseItems = new Map(ledger.items.map((item) => [item.requirementId, item]));
  await prisma.$transaction(async (tx) => {
    // A double click must not save every suggestion twice.
    await lockFor(tx, `mapping:${ledgerId}`);
    const earlier = await findLedgerProposals(tx, workspaceId, ledgerId, ["proposed", "rejected"]);
    const references = await loadReferences(tx, workspaceId, [...earlier, ...baseItems.values()]);
    const passages = (ids: string[]) => ids.map((id) => references.get(id)?.passage ?? id);

    // Saved together at the end: one round trip per table, not per suggestion.
    const newReferences: Prisma.SourceReferenceCreateManyInput[] = [];
    const newProposals: Prisma.EvidenceChangeProposalCreateManyInput[] = [];
    const events: NewAuditEvent[] = [];
    for (const suggestion of verified) {
      const item = baseItems.get(suggestion.requirementId);
      if (!item) continue;
      const key = claimKey(
        suggestion.state,
        suggestion.hasConflict,
        suggestion.sources.map((source) => source.passage),
      );
      const approved = claimKey(item.state, item.hasConflict, passages(item.sourceReferenceIds));
      const known = earlier.some(
        (proposal) =>
          proposal.evidenceItemId === item.id &&
          proposal.baseRevision === item.revision &&
          key ===
            claimKey(
              proposal.proposedState,
              proposal.proposedHasConflict,
              passages(proposal.sourceReferenceIds),
            ),
      );
      if (key === approved || known) continue;

      const owner = { workspaceId, candidateId, requirementId: item.requirementId };
      const sources = suggestion.sources.map((source) => ({ ...source, ...owner, id: randomUUID() }));
      const proposalId = randomUUID();
      newReferences.push(...sources);
      newProposals.push({
        ...owner,
        id: proposalId,
        ledgerId,
        evidenceItemId: item.id,
        baseRevision: item.revision,
        baseLedgerVersion: version,
        existingState: item.state,
        proposedState: suggestion.state,
        proposedSummary: suggestion.summary,
        proposedHasConflict: suggestion.hasConflict,
        proposedConflictExplanation: suggestion.conflictExplanation,
        sourceReferenceIds: sources.map((source) => source.id),
        reason: suggestion.reason,
        origin,
      });
      events.push({
        action: "EVIDENCE_PROPOSED",
        entityType: "EVIDENCE_PROPOSAL",
        entityId: proposalId,
        summary: `Proposed changing evidence from ${item.state} to ${suggestion.state}`,
        agent: "evidence-mapping",
      });
    }
    if (newProposals.length === 0) return;
    await tx.sourceReference.createMany({ data: newReferences });
    await tx.evidenceChangeProposal.createMany({ data: newProposals });
    await recordAudit(tx, context, ...events);
  });
}

/**
 * Maps a candidate's resumes to the job's requirements. The result is a set of
 * proposals: the approved ledger never changes here. Safe to repeat, because a
 * suggestion is not added again when it is already approved or waiting for review,
 * or when a person rejected it and the evidence has not changed since.
 */
export async function mapEvidence(
  { prisma, orchestrator }: Dependencies,
  context: AuditContext,
  jobId: string,
  candidateId: string,
): Promise<MapEvidenceResponse> {
  const { workspaceId, requestId } = context;
  const [job, candidate, existing] = await Promise.all([
    findJobWithRequirements(prisma, workspaceId, jobId),
    requireCandidate(prisma, workspaceId, candidateId),
    findLedger(prisma, workspaceId, jobId, candidateId),
  ]);
  if (!job) throw new AppError("NOT_FOUND", "Job not found");
  if (job.status !== "READY" || job.requirements.length === 0) {
    throw new AppError("CONFLICT", "This job has no approved requirements yet");
  }
  const resumes = readableResumes(candidate);
  if (candidate.status !== "READY" || resumes.length === 0) {
    throw new AppError("CONFLICT", "Process this candidate's resume first");
  }

  const requirementIds = job.requirements.map((requirement) => requirement.id);
  let before = existing;
  // Only for a new ledger, or requirements added to the job since the last run.
  if (before?.items.length !== requirementIds.length) {
    await prisma.$transaction(async (tx) => {
      const current = await lockJobForLedger(tx, workspaceId, jobId);
      await ensureLedger(tx, { workspaceId, jobId, candidateId }, current);
    });
    before = await requireLedger(prisma, workspaceId, jobId, candidateId);
  }
  const { id: ledgerId } = before;

  // Outside any transaction, because a live model can take a minute.
  const { data } = await orchestrator.run(
    evidenceMappingAgent,
    {
      ...ledgerContext(job, before),
      documents: resumes.map(({ id, text }) => ({ id, text })),
      notes: [],
    },
    { requestId },
  );
  const { verified, discarded } = verifySuggestions(
    data.suggestions,
    new Set(requirementIds),
    resumes,
    [],
  );

  await saveSuggestions(prisma, context, before, verified, "RESUME_MAPPING");

  const [ledger, proposals] = await Promise.all([
    getLedger(prisma, workspaceId, jobId, candidateId),
    findLedgerProposals(prisma, workspaceId, ledgerId, ["proposed"]),
  ]);
  const references = await loadReferences(prisma, workspaceId, proposals);
  return { ledger, proposals: proposals.map((row) => toProposal(row, references)), discarded };
}

export interface NoteToMap {
  id: string;
  text: string;
  question: string | null;
  requirementId: string | null;
}

/**
 * Suggests evidence changes from interview notes. The resumes go along, so that the
 * agent can notice when the two disagree, but only suggestions that quote one of
 * these notes are kept. The approved ledger never changes here.
 */
export async function mapNotes(
  { prisma, orchestrator }: Dependencies,
  context: AuditContext,
  jobId: string,
  candidateId: string,
  notes: NoteToMap[],
): Promise<NoteEvidenceResponse> {
  const { workspaceId, requestId } = context;
  const [job, candidate, ledger] = await Promise.all([
    findJobWithRequirements(prisma, workspaceId, jobId),
    requireCandidate(prisma, workspaceId, candidateId),
    requireLedger(prisma, workspaceId, jobId, candidateId),
  ]);
  if (!job) throw new AppError("NOT_FOUND", "Job not found");
  if (job.status !== "READY" || job.requirements.length === 0) {
    throw new AppError("CONFLICT", "This job has no approved requirements yet");
  }
  const resumes = readableResumes(candidate);

  const { data } = await orchestrator.run(
    evidenceMappingAgent,
    {
      ...ledgerContext(job, ledger),
      documents: resumes.map(({ id, text }) => ({ id, text })),
      notes,
    },
    { requestId },
  );
  const { verified, discarded } = verifySuggestions(
    data.suggestions,
    new Set(job.requirements.map(({ id }) => id)),
    resumes,
    notes,
  );
  const fromNotes = verified.filter(({ sources }) =>
    sources.some((source) => source.sourceType === "interview_note"),
  );
  await saveSuggestions(prisma, context, ledger, fromNotes, "INTERVIEW_UPDATE");

  const open = await findLedgerProposals(prisma, workspaceId, ledger.id, ["proposed"]);
  const references = await loadReferences(prisma, workspaceId, open);
  const noteIds = new Set(notes.map(({ id }) => id));
  const proposals = open
    .map((row) => toProposal(row, references))
    .filter(({ proposed }) =>
      proposed.sources.some((source) => noteIds.has(source.interviewNoteId ?? "")),
    );
  return { proposals, discarded };
}

async function requireLedger(
  prisma: PrismaClient,
  workspaceId: string,
  jobId: string,
  candidateId: string,
) {
  const ledger = await findLedger(prisma, workspaceId, jobId, candidateId);
  if (!ledger) throw new AppError("NOT_FOUND", "This candidate has no ledger for this job");
  return ledger;
}

export async function getLedger(
  prisma: PrismaClient,
  workspaceId: string,
  jobId: string,
  candidateId: string,
): Promise<EvidenceLedger> {
  const ledger = await requireLedger(prisma, workspaceId, jobId, candidateId);
  return toLedger(ledger, await loadReferences(prisma, workspaceId, ledger.items));
}

export async function getEvidenceHistory(
  prisma: PrismaClient,
  workspaceId: string,
  evidenceItemId: string,
): Promise<{ revisions: EvidenceRevision[] }> {
  const rows = await findEvidenceHistory(prisma, workspaceId, evidenceItemId);
  if (rows.length === 0) throw new AppError("NOT_FOUND", "Evidence item not found");
  const references = await loadReferences(prisma, workspaceId, rows);
  return { revisions: rows.map((row) => toRevision(row, references)) };
}
