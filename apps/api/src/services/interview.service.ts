import {
  InterviewNoteSchema,
  InterviewQuestionSchema,
  InterviewSessionSchema,
  type CreateInterviewRequest,
  type CreateNoteRequest,
  type InterviewDetail,
  type InterviewNote,
  type InterviewQuestionKind,
  type InterviewSession,
  type NoteEvidenceResponse,
  type QuestionList,
} from "@hireflow/shared";
import { interviewIntelligenceAgent, type QuestionSuggestion } from "../agents/contracts.js";
import type { EvidenceItem, PrismaClient } from "../generated/prisma/client.js";
import type { Orchestrator } from "../orchestration/orchestrator.js";
import { refusalFor } from "../queries/guard.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import { lockFor } from "../repositories/candidate.repository.js";
import { ensureLedger, findLedger } from "../repositories/evidence.repository.js";
import {
  findInterview,
  findInterviews,
  type InterviewWithDetail,
  type InterviewWithNames,
} from "../repositories/interview.repository.js";
import { findJobWithRequirements, lockJobForLedger } from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { requireCandidate } from "./candidate.service.js";
import { ledgerContext, mapNotes, readableResumes } from "./evidence-mapping.service.js";
import { toPage, withIsoDates } from "./mapping.js";
import { looksLikeInstruction } from "./source-verification.service.js";

interface Dependencies {
  prisma: PrismaClient;
  orchestrator: Orchestrator;
}

const toSession = (row: InterviewWithNames): InterviewSession =>
  InterviewSessionSchema.parse({
    ...withIsoDates(row),
    jobId: row.ledger.jobId,
    candidateId: row.ledger.candidateId,
  });
const namesOf = ({ ledger }: InterviewWithNames) => ({
  candidateName: ledger.candidate.displayName,
  jobTitle: ledger.job.title,
});
const withIsoCreated = <T extends { createdAt: Date }>(row: T) => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

export async function requireInterview(
  prisma: PrismaClient,
  workspaceId: string,
  sessionId: string,
): Promise<InterviewWithDetail> {
  const row = await findInterview(prisma, workspaceId, sessionId);
  if (!row) throw new AppError("NOT_FOUND", "Interview not found");
  return row;
}

export async function listInterviews(
  prisma: PrismaClient,
  workspaceId: string,
  {
    limit,
    ...query
  }: {
    limit: number;
    cursor?: string | undefined;
    candidateId?: string | undefined;
    jobId?: string | undefined;
  },
) {
  const rows = await findInterviews(prisma, workspaceId, { ...query, take: limit + 1 });
  return toPage(rows, limit, (row) => ({ ...toSession(row), ...namesOf(row) }));
}

export async function getInterview(
  prisma: PrismaClient,
  workspaceId: string,
  sessionId: string,
): Promise<InterviewDetail> {
  const row = await requireInterview(prisma, workspaceId, sessionId);
  return {
    session: toSession(row),
    ...namesOf(row),
    questions: row.questions.map((item) => InterviewQuestionSchema.parse(withIsoCreated(item))),
    notes: row.notes.map((item) => InterviewNoteSchema.parse(withIsoCreated(item))),
    reports: row.reports.map(withIsoCreated),
  };
}

/** The candidate must already belong to the job, which uploading the resume takes care of. */
export async function createInterview(
  prisma: PrismaClient,
  context: AuditContext,
  { jobId, candidateId, title }: CreateInterviewRequest,
): Promise<InterviewSession> {
  const { workspaceId } = context;
  const [job, existing] = await Promise.all([
    findJobWithRequirements(prisma, workspaceId, jobId),
    findLedger(prisma, workspaceId, jobId, candidateId),
  ]);
  if (!job) throw new AppError("NOT_FOUND", "Job not found");
  if (!existing) throw new AppError("NOT_FOUND", "This candidate is not in this job");
  if (job.status !== "READY" || job.requirements.length === 0) {
    throw new AppError("CONFLICT", "This job has no approved requirements yet");
  }

  const session = await prisma.$transaction(async (tx) => {
    const requirementIds = await lockJobForLedger(tx, workspaceId, jobId);
    // Adds requirements that the job gained after the ledger was created.
    const { ledgerId } = await ensureLedger(tx, { workspaceId, jobId, candidateId }, requirementIds);
    const created = await tx.interviewSession.create({ data: { workspaceId, ledgerId, title } });
    await recordAudit(tx, context, {
      action: "INTERVIEW_CREATED",
      entityType: "INTERVIEW_SESSION",
      entityId: created.id,
      summary: "Interview session created",
    });
    return created;
  });
  return InterviewSessionSchema.parse({ ...withIsoDates(session), jobId, candidateId });
}

/** Notes cannot be edited, because evidence quotes them. A correction is a new note. */
export async function addNote(
  prisma: PrismaClient,
  context: AuditContext,
  sessionId: string,
  { questionId, text }: CreateNoteRequest,
): Promise<InterviewNote> {
  const { workspaceId } = context;
  const session = await requireInterview(prisma, workspaceId, sessionId);
  // The database only checks the workspace, so the session is checked here.
  if (questionId && !session.questions.some(({ id }) => id === questionId)) {
    throw new AppError("NOT_FOUND", "This question is not part of the interview");
  }
  const note = await prisma.$transaction(async (tx) => {
    const created = await tx.interviewNote.create({
      data: { workspaceId, sessionId, questionId, text },
    });
    await tx.interviewSession.update({ where: { id: sessionId }, data: { status: "IN_PROGRESS" } });
    await recordAudit(tx, context, {
      action: "NOTE_ADDED",
      entityType: "INTERVIEW_NOTE",
      entityId: created.id,
      summary: "Interview note added",
    });
    return created;
  });
  return InterviewNoteSchema.parse(withIsoCreated(note));
}

/** The selected notes with the questions they answer. All must be from this interview. */
function selectNotes(session: InterviewWithDetail, noteIds: string[]) {
  const questions = new Map(session.questions.map((question) => [question.id, question]));
  const wanted = new Set(noteIds);
  const notes = session.notes.filter(({ id }) => wanted.has(id));
  if (notes.length !== wanted.size) {
    throw new AppError("NOT_FOUND", "A note is not part of this interview");
  }
  return notes.map(({ id, text, questionId }) => {
    const question = questionId ? questions.get(questionId) : undefined;
    return {
      id,
      text,
      question: question?.text ?? null,
      requirementId: question?.requirementId ?? null,
    };
  });
}

export async function proposeEvidence(
  dependencies: Dependencies,
  context: AuditContext,
  sessionId: string,
  noteIds: string[],
): Promise<NoteEvidenceResponse> {
  const session = await requireInterview(dependencies.prisma, context.workspaceId, sessionId);
  const { jobId, candidateId } = session.ledger;
  return mapNotes(dependencies, context, jobId, candidateId, selectNotes(session, noteIds));
}

/** Conflicts and unclear evidence first, then partial, then missing. This orders topics, not people. */
const gapOrder = ({ state, hasConflict }: Pick<EvidenceItem, "state" | "hasConflict">) =>
  hasConflict ? 0 : ["unclear", "partial", "missing", "supported"].indexOf(state) + 1;

const MAX_FOLLOW_UPS = 5;

/**
 * True when a question must not be shown. The prompt asks for the same, but a model
 * can ignore a prompt. It only catches known wording, so a person still chooses
 * which questions to ask.
 */
const breaksRules = ({ text, rationale }: QuestionSuggestion) =>
  [text, rationale].some((part) => refusalFor(part) === "SENSITIVE" || looksLikeInstruction(part));

async function writeQuestions(
  { prisma, orchestrator }: Dependencies,
  context: AuditContext,
  sessionId: string,
  request: { kind: "INITIAL"; count: number } | { kind: "FOLLOW_UP"; noteIds: string[] },
): Promise<QuestionList> {
  const { workspaceId, requestId } = context;
  const session = await requireInterview(prisma, workspaceId, sessionId);
  const notes = request.kind === "FOLLOW_UP" ? selectNotes(session, request.noteIds) : [];
  const { jobId, candidateId } = session.ledger;
  const [job, candidate, ledger] = await Promise.all([
    findJobWithRequirements(prisma, workspaceId, jobId),
    requireCandidate(prisma, workspaceId, candidateId),
    findLedger(prisma, workspaceId, jobId, candidateId),
  ]);
  if (!job || !ledger) throw new AppError("NOT_FOUND", "Interview not found");

  const { requirements, currentEvidence } = ledgerContext(job, ledger);
  let topics = requirements;
  if (request.kind === "INITIAL") {
    const items = new Map(ledger.items.map((item) => [item.requirementId, item]));
    const order = ({ id, importance }: (typeof requirements)[number]) => {
      const item = items.get(id);
      return (item ? gapOrder(item) : 3) + (importance === "REQUIRED" ? 0 : 10);
    };
    const hasGap = ({ id }: { id: string }) => {
      const item = items.get(id);
      return !item || item.state !== "supported" || item.hasConflict;
    };
    const gaps = requirements.filter(hasGap);
    const asked = new Set(
      session.questions.filter(({ kind }) => kind === "INITIAL").map((item) => item.requirementId),
    );
    // With no gaps left, the questions ask for depth instead.
    topics = (gaps.length > 0 ? gaps : requirements)
      .filter(({ id }) => !asked.has(id))
      .sort((a, b) => order(a) - order(b));
    if (topics.length === 0) {
      throw new AppError(
        "CONFLICT",
        "Every open requirement already has a question. Add a note to ask a follow-up",
      );
    }
  }
  const count = request.kind === "INITIAL" ? request.count : MAX_FOLLOW_UPS;

  // Outside any transaction, because a live model can take a minute.
  const { data } = await orchestrator.run(
    interviewIntelligenceAgent,
    {
      mode: request.kind,
      count,
      requirements: topics,
      currentEvidence,
      documents: readableResumes(candidate).map(({ id, text }) => ({ id, text })),
      previousQuestions: session.questions.map(({ text }) => text),
      notes,
    },
    { requestId },
  );

  const topicIds = new Set(topics.map(({ id }) => id));
  const noteIds = new Set(notes.map(({ id }) => id));
  const valid = data.questions.filter(
    (question) =>
      topicIds.has(question.requirementId) &&
      (request.kind === "INITIAL" ? question.noteId === null : noteIds.has(question.noteId ?? "")) &&
      !breaksRules(question),
  );
  const questions = await saveQuestions(
    prisma,
    context,
    sessionId,
    request.kind,
    valid.slice(0, count),
  );
  return { questions, discarded: data.questions.length - valid.length };
}

async function saveQuestions(
  prisma: PrismaClient,
  context: AuditContext,
  sessionId: string,
  kind: InterviewQuestionKind,
  suggestions: QuestionSuggestion[],
) {
  const { workspaceId } = context;
  const rows = await prisma.$transaction(async (tx) => {
    // A double click must not save the same questions twice.
    await lockFor(tx, `questions:${sessionId}`);
    const existing = await tx.interviewQuestion.findMany({
      where: { sessionId, workspaceId },
      select: { text: true, kind: true, requirementId: true, position: true },
    });
    const texts = new Set(existing.map(({ text }) => text));
    const asked = new Set(
      existing.filter((item) => item.kind === "INITIAL").map(({ requirementId }) => requirementId),
    );
    const added = suggestions.filter(({ text, requirementId }) => {
      if (texts.has(text) || (kind === "INITIAL" && asked.has(requirementId))) return false;
      texts.add(text);
      if (kind === "INITIAL") {
        asked.add(requirementId);
      }
      return true;
    });
    if (added.length === 0) return [];
    const next = Math.max(-1, ...existing.map(({ position }) => position)) + 1;
    const saved = await tx.interviewQuestion.createManyAndReturn({
      data: added.map(({ requirementId, noteId, text, rationale }, index) => ({
        workspaceId,
        sessionId,
        requirementId,
        kind,
        triggerNoteId: noteId,
        text,
        rationale,
        position: next + index,
      })),
    });
    await recordAudit(tx, context, {
      action: "QUESTIONS_GENERATED",
      entityType: "INTERVIEW_SESSION",
      entityId: sessionId,
      summary: `${saved.length} ${kind === "INITIAL" ? "interview" : "follow-up"} ${saved.length === 1 ? "question" : "questions"} generated`,
      agent: "interview-intelligence",
    });
    return saved;
  });
  return rows
    .sort((a, b) => a.position - b.position)
    .map((row) => InterviewQuestionSchema.parse(withIsoCreated(row)));
}

export const generateQuestions = (
  dependencies: Dependencies,
  context: AuditContext,
  sessionId: string,
  count: number,
) => writeQuestions(dependencies, context, sessionId, { kind: "INITIAL", count });

export const generateFollowUps = (
  dependencies: Dependencies,
  context: AuditContext,
  sessionId: string,
  noteIds: string[],
) => writeQuestions(dependencies, context, sessionId, { kind: "FOLLOW_UP", noteIds });
