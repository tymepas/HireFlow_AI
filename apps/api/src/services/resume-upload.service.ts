import { createHash, randomUUID } from "node:crypto";
import { SourceDocumentSchema, type JobStatus, type ResumeUploadResponse } from "@hireflow/shared";
import type { Logger } from "pino";
import { DocumentRejectedError, extractDocument, safeFileName } from "../documents/extract.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { UploadedFile } from "../middleware/upload.js";
import { recordAudit, type AuditContext, type NewAuditEvent } from "../repositories/audit.repository.js";
import {
  findCandidate,
  findCandidateByResume,
  lockFor,
  type CandidateWithDetail,
} from "../repositories/candidate.repository.js";
import { ensureLedger } from "../repositories/evidence.repository.js";
import { findJobWithRequirements, lockJobForLedger } from "../repositories/job.repository.js";
import { AppError } from "../utils/errors.js";
import { toCandidate } from "./candidate.service.js";
import { documentPath, type DocumentStorage } from "./document-storage.service.js";
import { withIsoDates } from "./mapping.js";

interface Dependencies {
  prisma: PrismaClient;
  storage: DocumentStorage;
  logger: Logger;
}
type Result = ResumeUploadResponse["results"][number];

/**
 * Any job that exists and is not archived takes resumes. So does one that is being analyzed:
 * an analysis never replaces requirements that a ledger refers to.
 */
function assertTakesResumes<T extends { status: JobStatus }>(job: T | null): asserts job is T {
  if (!job) throw new AppError("NOT_FOUND", "Job not found");
  if (job.status === "ARCHIVED") {
    throw new AppError("CONFLICT", "This job is archived, so resumes cannot be added to it");
  }
}

/**
 * Stores each resume and creates its candidate and ledger. Files are handled one
 * at a time, and one bad file does not affect the others. The profile is extracted
 * by a separate request, so a slow model cannot make an upload time out.
 *
 * When the client disconnects, the file being read is given up and the rest are not
 * started. Files that were already saved stay: uploading them again is safe.
 */
export async function uploadResumes(
  dependencies: Dependencies,
  context: AuditContext,
  jobId: string,
  files: UploadedFile[],
  signal: AbortSignal,
): Promise<ResumeUploadResponse> {
  // Only to refuse early. Reading files takes a while, so each save checks the job again.
  assertTakesResumes(await findJobWithRequirements(dependencies.prisma, context.workspaceId, jobId));

  const results: Result[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    results.push(await acceptFile(dependencies, context, jobId, file, signal));
  }
  return { results };
}

async function acceptFile(
  { prisma, storage, logger }: Dependencies,
  context: AuditContext,
  jobId: string,
  file: UploadedFile,
  signal: AbortSignal,
): Promise<Result> {
  const fileName = safeFileName(file.name);
  const reject = (reason: Extract<Result, { outcome: "REJECTED" }>["reason"]): Result => ({
    outcome: "REJECTED",
    fileName,
    reason,
  });
  if (file.tooLarge) return reject("TOO_LARGE");

  let extracted;
  try {
    extracted = await extractDocument(fileName, file.bytes, signal);
  } catch (error) {
    if (!(error instanceof DocumentRejectedError)) throw error;
    if (error.reason === "BUSY" && error.cause instanceof Error) {
      // The cause is written by isolated.ts and never holds text from the file.
      logger.error({ requestId: context.requestId, why: error.cause.message }, "could not read a document");
    }
    return reject(error.reason);
  }

  const { workspaceId } = context;
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const known = await findCandidateByResume(prisma, workspaceId, sha256);
  // The last moment at which nothing has been written yet.
  signal.throwIfAborted();
  if (known) return (await addToJob(prisma, context, jobId, known, fileName)) ?? reject("DUPLICATE");

  const candidateId = randomUUID();
  const documentId = randomUUID();
  const path = documentPath({ workspaceId, ownerId: candidateId, documentId });
  const removeFile = async () => {
    await storage.remove([path]).catch(() => {
      // The path holds only IDs, so it is safe to log for a manual clean-up.
      logger.error({ requestId: context.requestId, path }, "could not remove an unused file");
    });
  };
  try {
    await storage.upload(path, file.bytes, extracted.mimeType);
  } catch {
    // The upload may have arrived even though the response did not.
    await removeFile();
    return reject("STORAGE_FAILED");
  }
  if (signal.aborted) {
    await removeFile();
    throw signal.reason;
  }

  // From here on it is finished even without a client, so that it is saved as a whole.
  let saved: CandidateWithDetail | "ALREADY_SAVED";
  try {
    saved = await prisma.$transaction(async (tx) => {
      // Two uploads of the same file at once must not create two candidates.
      await lockFor(tx, `resume:${workspaceId}:${sha256}`);
      if (await findCandidateByResume(tx, workspaceId, sha256)) return "ALREADY_SAVED";

      await tx.candidate.create({
        data: {
          id: candidateId,
          workspaceId,
          // Replaced by the name in the resume once it has been processed.
          displayName: fileName.replace(/\.[a-z0-9]+$/i, "") || "New candidate",
          documents: {
            create: {
              id: documentId,
              kind: "RESUME",
              fileName,
              mimeType: extracted.mimeType,
              sizeBytes: file.bytes.byteLength,
              sha256,
              storagePath: path,
              extractedText: extracted.text,
            },
          },
        },
      });
      await createLedger(
        tx,
        context,
        jobId,
        candidateId,
        {
          action: "CANDIDATE_CREATED",
          entityType: "CANDIDATE",
          entityId: candidateId,
          summary: "Candidate created from an uploaded resume",
        },
        {
          action: "DOCUMENT_UPLOADED",
          entityType: "SOURCE_DOCUMENT",
          entityId: documentId,
          summary: "Resume uploaded",
        },
      );
      const candidate = await findCandidate(tx, workspaceId, candidateId);
      if (!candidate) throw new Error("The new candidate could not be read");
      return candidate;
    });
  } catch (error) {
    await removeFile();
    throw error;
  }
  if (saved === "ALREADY_SAVED") {
    await removeFile();
    return reject("DUPLICATE");
  }
  return accepted(saved, fileName);
}

/** The same resume for another job: reuse the candidate. Null when already there. */
async function addToJob(
  prisma: PrismaClient,
  context: AuditContext,
  jobId: string,
  candidate: CandidateWithDetail,
  fileName: string,
): Promise<Result | null> {
  if (candidate.ledgers.some((ledger) => ledger.jobId === jobId)) return null;
  await prisma.$transaction((tx) => createLedger(tx, context, jobId, candidate.id));
  return accepted(candidate, fileName);
}

/** Throws when the job no longer takes resumes, so that the caller's transaction saves nothing. */
async function createLedger(
  tx: Parameters<typeof ensureLedger>[0],
  context: AuditContext,
  jobId: string,
  candidateId: string,
  ...earlierEvents: NewAuditEvent[]
) {
  const job = await lockJobForLedger(tx, context.workspaceId, jobId);
  assertTakesResumes(job);
  const { ledgerId } = await ensureLedger(
    tx,
    { workspaceId: context.workspaceId, jobId, candidateId },
    job.requirements.map((requirement) => requirement.id),
  );
  await recordAudit(tx, context, ...earlierEvents, {
    action: "LEDGER_CREATED",
    entityType: "EVIDENCE_LEDGER",
    entityId: ledgerId,
    summary: "Evidence ledger created with every requirement missing",
  });
}

function accepted(candidate: CandidateWithDetail, fileName: string): Result {
  const document = candidate.documents.at(-1);
  if (!document) throw new Error("An accepted candidate must have a resume");
  return {
    outcome: "ACCEPTED",
    fileName,
    candidate: toCandidate(candidate),
    document: SourceDocumentSchema.parse(withIsoDates(document)),
  };
}
