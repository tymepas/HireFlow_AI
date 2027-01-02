import { CandidateProfileSchema, type CandidateDetail, type CandidateProfile } from "@hireflow/shared";
import { z } from "zod";
import { resumeIntelligenceAgent, type ResumeExtraction } from "../agents/contracts.js";
import { findPassage } from "../documents/locate.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Orchestrator } from "../orchestration/orchestrator.js";
import { recordAudit, type AuditContext } from "../repositories/audit.repository.js";
import { claimResume } from "../repositories/candidate.repository.js";
import { AppError } from "../utils/errors.js";
import { requireCandidate, toCandidateDetail } from "./candidate.service.js";
import { groundInResume, type ResumeSource } from "./source-verification.service.js";

/**
 * Keeps only what the resume supports. Quotes are looked up in the stored text,
 * entries without a real quote are dropped, and contact details must appear in
 * the resume word for word.
 */
export function groundExtraction(extraction: ResumeExtraction, source: ResumeSource) {
  const keep = <T extends { quotes: string[] }>(entries: T[]) =>
    entries.flatMap(({ quotes, ...entry }) => {
      const sources = quotes.flatMap((quote) => groundInResume(quote, source) ?? []);
      return sources.length > 0 ? [{ ...entry, sources }] : [];
    });
  const ifPresent = (value: string | null) =>
    value && findPassage(source.text, value) ? value.trim() : null;

  const profile: CandidateProfile = CandidateProfileSchema.parse({
    headline: ifPresent(extraction.headline),
    summary: extraction.summary ? (keep([extraction.summary])[0] ?? null) : null,
    skills: keep(extraction.skills),
    experience: keep(extraction.experience),
    projects: keep(extraction.projects),
    education: keep(extraction.education),
    certifications: keep(extraction.certifications),
  });
  const email = z.email().safeParse(ifPresent(extraction.email));
  return {
    profile,
    displayName: ifPresent(extraction.displayName),
    email: email.success ? email.data : null,
    phone: ifPresent(extraction.phone),
  };
}

/**
 * Extracts the profile from a candidate's resume. Safe to repeat: a finished
 * candidate is returned as it is, and a failed one is tried again.
 */
export async function processCandidate(
  { prisma, orchestrator }: { prisma: PrismaClient; orchestrator: Orchestrator },
  context: AuditContext,
  candidateId: string,
): Promise<CandidateDetail> {
  const { workspaceId, requestId } = context;
  const candidate = await requireCandidate(prisma, workspaceId, candidateId);
  if (candidate.status === "READY") return toCandidateDetail(candidate);
  const document = candidate.documents.at(-1);
  if (!document?.extractedText) {
    throw new AppError("CONFLICT", "This candidate has no resume to process");
  }
  if (!(await claimResume(prisma, workspaceId, document.id))) {
    throw new AppError("CONFLICT", "This resume is already being processed");
  }

  const setStatus = (status: "PROCESSING" | "FAILED") =>
    prisma.candidate.updateMany({ where: { id: candidateId, workspaceId }, data: { status } });
  try {
    await setStatus("PROCESSING");
    const source: ResumeSource = {
      id: document.id,
      text: document.extractedText,
      mimeType: document.mimeType as ResumeSource["mimeType"],
    };
    const { data } = await orchestrator.run(
      resumeIntelligenceAgent,
      { document: { id: source.id, text: source.text } },
      { requestId },
    );
    const { displayName, ...details } = groundExtraction(data, source);

    await prisma.$transaction(async (tx) => {
      await tx.candidate.updateMany({
        where: { id: candidateId, workspaceId },
        data: { ...details, ...(displayName ? { displayName } : {}), status: "READY" },
      });
      await tx.sourceDocument.updateMany({
        where: { id: document.id, workspaceId },
        data: { status: "READY" },
      });
      await recordAudit(tx, context, {
        action: "CANDIDATE_UPDATED",
        entityType: "CANDIDATE",
        entityId: candidateId,
        summary: "Profile extracted from the resume",
        agent: "resume-intelligence",
      });
    });
  } catch (error) {
    // Best effort: if this fails too, the run counts as abandoned after a few minutes.
    await Promise.allSettled([
      setStatus("FAILED"),
      prisma.sourceDocument.updateMany({
        where: { id: document.id, workspaceId },
        data: { status: "FAILED" },
      }),
    ]);
    throw error;
  }
  return toCandidateDetail(await requireCandidate(prisma, workspaceId, candidateId));
}
