-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('DRAFT', 'ANALYZING', 'READY', 'FAILED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "RequirementCategory" AS ENUM ('SKILL', 'EXPERIENCE', 'EDUCATION', 'CERTIFICATION', 'RESPONSIBILITY', 'OTHER');

-- CreateEnum
CREATE TYPE "RequirementImportance" AS ENUM ('REQUIRED', 'PREFERRED');

-- CreateEnum
CREATE TYPE "CandidateStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "SourceDocumentKind" AS ENUM ('JOB_DESCRIPTION', 'RESUME');

-- CreateEnum
CREATE TYPE "SourceDocumentStatus" AS ENUM ('UPLOADED', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "EvidenceState" AS ENUM ('supported', 'partial', 'unclear', 'missing');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('proposed', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "SourceType" AS ENUM ('resume', 'interview_note');

-- CreateEnum
CREATE TYPE "EvidenceOrigin" AS ENUM ('LEDGER_CREATED', 'RESUME_MAPPING', 'INTERVIEW_UPDATE', 'RECRUITER_EDIT');

-- CreateEnum
CREATE TYPE "InterviewSessionStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "InterviewQuestionKind" AS ENUM ('INITIAL', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('RECRUITER', 'AGENT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('JOB_CREATED', 'JOB_ANALYZED', 'DOCUMENT_UPLOADED', 'CANDIDATE_CREATED', 'CANDIDATE_UPDATED', 'CANDIDATE_DELETED', 'LEDGER_CREATED', 'EVIDENCE_PROPOSED', 'EVIDENCE_PROPOSAL_APPROVED', 'EVIDENCE_PROPOSAL_REJECTED', 'INTERVIEW_CREATED', 'QUESTIONS_GENERATED', 'NOTE_ADDED', 'REPORT_GENERATED', 'CANDIDATES_QUERIED');

-- CreateEnum
CREATE TYPE "AuditEntityType" AS ENUM ('JOB', 'CANDIDATE', 'SOURCE_DOCUMENT', 'EVIDENCE_LEDGER', 'EVIDENCE_ITEM', 'EVIDENCE_PROPOSAL', 'INTERVIEW_SESSION', 'INTERVIEW_NOTE', 'EVALUATION_REPORT');

-- CreateTable
CREATE TABLE "workspaces" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "department" VARCHAR(120),
    "location" VARCHAR(120),
    "description" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_requirements" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "category" "RequirementCategory" NOT NULL,
    "importance" "RequirementImportance" NOT NULL,
    "position" INTEGER NOT NULL,
    "source_excerpt" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "job_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidates" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "display_name" VARCHAR(200) NOT NULL,
    "email" VARCHAR(320),
    "phone" VARCHAR(40),
    "status" "CandidateStatus" NOT NULL DEFAULT 'PROCESSING',
    "profile" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_documents" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "kind" "SourceDocumentKind" NOT NULL,
    "job_id" UUID,
    "candidate_id" UUID,
    "file_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "storage_path" TEXT NOT NULL,
    "extracted_text" TEXT,
    "status" "SourceDocumentStatus" NOT NULL DEFAULT 'UPLOADED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "source_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_references" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "source_type" "SourceType" NOT NULL,
    "source_document_id" UUID,
    "interview_note_id" UUID,
    "page" INTEGER,
    "section" VARCHAR(200),
    "passage" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_ledgers" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "evidence_ledgers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_items" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "state" "EvidenceState" NOT NULL DEFAULT 'missing',
    "summary" TEXT NOT NULL,
    "has_conflict" BOOLEAN NOT NULL DEFAULT false,
    "conflict_explanation" TEXT,
    "source_reference_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "origin" "EvidenceOrigin" NOT NULL DEFAULT 'LEDGER_CREATED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "evidence_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_revisions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "evidence_item_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "state" "EvidenceState" NOT NULL,
    "summary" TEXT NOT NULL,
    "has_conflict" BOOLEAN NOT NULL DEFAULT false,
    "conflict_explanation" TEXT,
    "source_reference_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "origin" "EvidenceOrigin" NOT NULL,
    "reason" TEXT NOT NULL,
    "proposal_id" UUID,
    "approved_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_change_proposals" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "evidence_item_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "base_revision" INTEGER NOT NULL,
    "base_ledger_version" INTEGER NOT NULL,
    "existing_state" "EvidenceState" NOT NULL,
    "proposed_state" "EvidenceState" NOT NULL,
    "proposed_summary" TEXT NOT NULL,
    "proposed_has_conflict" BOOLEAN NOT NULL DEFAULT false,
    "proposed_conflict_explanation" TEXT,
    "source_reference_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "reason" TEXT NOT NULL,
    "origin" "EvidenceOrigin" NOT NULL,
    "proposed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "review_status" "ReviewStatus" NOT NULL DEFAULT 'proposed',
    "reviewer_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "reviewer_explanation" TEXT,

    CONSTRAINT "evidence_change_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_sessions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" "InterviewSessionStatus" NOT NULL DEFAULT 'PLANNED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "interview_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_questions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "kind" "InterviewQuestionKind" NOT NULL,
    "trigger_note_id" UUID,
    "text" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_notes" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "question_id" UUID,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_reports" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "ledger_version" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "requirements" JSONB NOT NULL,
    "open_questions" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evaluation_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "actor_type" "AuditActorType" NOT NULL,
    "actor_id" UUID,
    "actor_name" VARCHAR(120),
    "action" "AuditAction" NOT NULL,
    "entity_type" "AuditEntityType" NOT NULL,
    "entity_id" UUID,
    "summary" VARCHAR(500) NOT NULL,
    "request_id" VARCHAR(128),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workspaces_slug_key" ON "workspaces"("slug");

-- CreateIndex
CREATE INDEX "jobs_workspace_id_created_at_idx" ON "jobs"("workspace_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_id_workspace_id_key" ON "jobs"("id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "job_requirements_id_workspace_id_key" ON "job_requirements"("id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "job_requirements_job_id_position_key" ON "job_requirements"("job_id", "position");

-- CreateIndex
CREATE INDEX "candidates_workspace_id_created_at_idx" ON "candidates"("workspace_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "candidates_id_workspace_id_key" ON "candidates"("id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "source_documents_storage_path_key" ON "source_documents"("storage_path");

-- CreateIndex
CREATE INDEX "source_documents_workspace_id_sha256_idx" ON "source_documents"("workspace_id", "sha256");

-- CreateIndex
CREATE INDEX "source_documents_candidate_id_idx" ON "source_documents"("candidate_id");

-- CreateIndex
CREATE INDEX "source_documents_job_id_idx" ON "source_documents"("job_id");

-- CreateIndex
CREATE UNIQUE INDEX "source_documents_id_candidate_id_workspace_id_key" ON "source_documents"("id", "candidate_id", "workspace_id");

-- CreateIndex
CREATE INDEX "source_references_candidate_id_requirement_id_idx" ON "source_references"("candidate_id", "requirement_id");

-- CreateIndex
CREATE INDEX "source_references_requirement_id_idx" ON "source_references"("requirement_id");

-- CreateIndex
CREATE INDEX "source_references_source_document_id_idx" ON "source_references"("source_document_id");

-- CreateIndex
CREATE INDEX "source_references_interview_note_id_idx" ON "source_references"("interview_note_id");

-- CreateIndex
CREATE INDEX "evidence_ledgers_candidate_id_idx" ON "evidence_ledgers"("candidate_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_ledgers_id_workspace_id_key" ON "evidence_ledgers"("id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_ledgers_id_candidate_id_workspace_id_key" ON "evidence_ledgers"("id", "candidate_id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_ledgers_job_id_candidate_id_key" ON "evidence_ledgers"("job_id", "candidate_id");

-- CreateIndex
CREATE INDEX "evidence_items_requirement_id_idx" ON "evidence_items"("requirement_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_items_id_workspace_id_key" ON "evidence_items"("id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_items_id_ledger_id_candidate_id_requirement_id_wor_key" ON "evidence_items"("id", "ledger_id", "candidate_id", "requirement_id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_items_ledger_id_requirement_id_key" ON "evidence_items"("ledger_id", "requirement_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_revisions_proposal_id_key" ON "evidence_revisions"("proposal_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_revisions_evidence_item_id_revision_key" ON "evidence_revisions"("evidence_item_id", "revision");

-- CreateIndex
CREATE INDEX "evidence_change_proposals_workspace_id_review_status_propos_idx" ON "evidence_change_proposals"("workspace_id", "review_status", "proposed_at");

-- CreateIndex
CREATE INDEX "evidence_change_proposals_evidence_item_id_idx" ON "evidence_change_proposals"("evidence_item_id");

-- CreateIndex
CREATE INDEX "evidence_change_proposals_candidate_id_idx" ON "evidence_change_proposals"("candidate_id");

-- CreateIndex
CREATE INDEX "interview_sessions_ledger_id_idx" ON "interview_sessions"("ledger_id");

-- CreateIndex
CREATE UNIQUE INDEX "interview_sessions_id_workspace_id_key" ON "interview_sessions"("id", "workspace_id");

-- CreateIndex
CREATE INDEX "interview_questions_requirement_id_idx" ON "interview_questions"("requirement_id");

-- CreateIndex
CREATE INDEX "interview_questions_trigger_note_id_idx" ON "interview_questions"("trigger_note_id");

-- CreateIndex
CREATE UNIQUE INDEX "interview_questions_id_workspace_id_key" ON "interview_questions"("id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "interview_questions_session_id_position_key" ON "interview_questions"("session_id", "position");

-- CreateIndex
CREATE INDEX "interview_notes_session_id_created_at_idx" ON "interview_notes"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "interview_notes_question_id_idx" ON "interview_notes"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "interview_notes_id_workspace_id_key" ON "interview_notes"("id", "workspace_id");

-- CreateIndex
CREATE INDEX "evaluation_reports_session_id_created_at_idx" ON "evaluation_reports"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_events_workspace_id_created_at_idx" ON "audit_events"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_events_workspace_id_entity_type_entity_id_idx" ON "audit_events"("workspace_id", "entity_type", "entity_id");

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_requirements" ADD CONSTRAINT "job_requirements_job_id_workspace_id_fkey" FOREIGN KEY ("job_id", "workspace_id") REFERENCES "jobs"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_documents" ADD CONSTRAINT "source_documents_job_id_workspace_id_fkey" FOREIGN KEY ("job_id", "workspace_id") REFERENCES "jobs"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_documents" ADD CONSTRAINT "source_documents_candidate_id_workspace_id_fkey" FOREIGN KEY ("candidate_id", "workspace_id") REFERENCES "candidates"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_references" ADD CONSTRAINT "source_references_candidate_id_workspace_id_fkey" FOREIGN KEY ("candidate_id", "workspace_id") REFERENCES "candidates"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_references" ADD CONSTRAINT "source_references_requirement_id_workspace_id_fkey" FOREIGN KEY ("requirement_id", "workspace_id") REFERENCES "job_requirements"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_references" ADD CONSTRAINT "source_references_source_document_id_candidate_id_workspac_fkey" FOREIGN KEY ("source_document_id", "candidate_id", "workspace_id") REFERENCES "source_documents"("id", "candidate_id", "workspace_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "source_references" ADD CONSTRAINT "source_references_interview_note_id_workspace_id_fkey" FOREIGN KEY ("interview_note_id", "workspace_id") REFERENCES "interview_notes"("id", "workspace_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "evidence_ledgers" ADD CONSTRAINT "evidence_ledgers_job_id_workspace_id_fkey" FOREIGN KEY ("job_id", "workspace_id") REFERENCES "jobs"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_ledgers" ADD CONSTRAINT "evidence_ledgers_candidate_id_workspace_id_fkey" FOREIGN KEY ("candidate_id", "workspace_id") REFERENCES "candidates"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_items" ADD CONSTRAINT "evidence_items_ledger_id_candidate_id_workspace_id_fkey" FOREIGN KEY ("ledger_id", "candidate_id", "workspace_id") REFERENCES "evidence_ledgers"("id", "candidate_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_items" ADD CONSTRAINT "evidence_items_requirement_id_workspace_id_fkey" FOREIGN KEY ("requirement_id", "workspace_id") REFERENCES "job_requirements"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_revisions" ADD CONSTRAINT "evidence_revisions_evidence_item_id_workspace_id_fkey" FOREIGN KEY ("evidence_item_id", "workspace_id") REFERENCES "evidence_items"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_revisions" ADD CONSTRAINT "evidence_revisions_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "evidence_change_proposals"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "evidence_change_proposals" ADD CONSTRAINT "evidence_change_proposals_evidence_item_id_ledger_id_candi_fkey" FOREIGN KEY ("evidence_item_id", "ledger_id", "candidate_id", "requirement_id", "workspace_id") REFERENCES "evidence_items"("id", "ledger_id", "candidate_id", "requirement_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_ledger_id_workspace_id_fkey" FOREIGN KEY ("ledger_id", "workspace_id") REFERENCES "evidence_ledgers"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_questions" ADD CONSTRAINT "interview_questions_session_id_workspace_id_fkey" FOREIGN KEY ("session_id", "workspace_id") REFERENCES "interview_sessions"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_questions" ADD CONSTRAINT "interview_questions_requirement_id_workspace_id_fkey" FOREIGN KEY ("requirement_id", "workspace_id") REFERENCES "job_requirements"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_questions" ADD CONSTRAINT "interview_questions_trigger_note_id_workspace_id_fkey" FOREIGN KEY ("trigger_note_id", "workspace_id") REFERENCES "interview_notes"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_notes" ADD CONSTRAINT "interview_notes_session_id_workspace_id_fkey" FOREIGN KEY ("session_id", "workspace_id") REFERENCES "interview_sessions"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_notes" ADD CONSTRAINT "interview_notes_question_id_workspace_id_fkey" FOREIGN KEY ("question_id", "workspace_id") REFERENCES "interview_questions"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_reports" ADD CONSTRAINT "evaluation_reports_session_id_workspace_id_fkey" FOREIGN KEY ("session_id", "workspace_id") REFERENCES "interview_sessions"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written below: rules the Prisma schema language cannot express.
-- ---------------------------------------------------------------------------

-- A document belongs to exactly one owner, and its kind decides which.
ALTER TABLE "source_documents"
  ADD CONSTRAINT "source_documents_owner_check" CHECK (
    ("kind" = 'RESUME' AND "candidate_id" IS NOT NULL AND "job_id" IS NULL)
    OR ("kind" = 'JOB_DESCRIPTION' AND "job_id" IS NOT NULL AND "candidate_id" IS NULL)
  ),
  ADD CONSTRAINT "source_documents_size_check" CHECK ("size_bytes" > 0);

-- A reference points at exactly the kind of source it names.
ALTER TABLE "source_references"
  ADD CONSTRAINT "source_references_source_check" CHECK (
    ("source_type" = 'resume' AND "source_document_id" IS NOT NULL AND "interview_note_id" IS NULL)
    OR ("source_type" = 'interview_note' AND "interview_note_id" IS NOT NULL
        AND "source_document_id" IS NULL AND "page" IS NULL AND "section" IS NULL)
  ),
  ADD CONSTRAINT "source_references_passage_check" CHECK (btrim("passage") <> '');

-- Same rule as evidenceClaimProblem() in @hireflow/shared.
CREATE FUNCTION "evidence_claim_valid"(
  "state" "EvidenceState", "reference_ids" UUID[], "has_conflict" BOOLEAN, "explanation" TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT "reference_ids" IS NOT NULL
    AND CASE
      WHEN "state"::text IN ('supported', 'partial') THEN cardinality("reference_ids") >= 1
      WHEN "state"::text = 'missing' THEN cardinality("reference_ids") = 0
      ELSE TRUE
    END
    AND (NOT "has_conflict" OR cardinality("reference_ids") >= 2)
    AND "has_conflict" = ("explanation" IS NOT NULL)
$$;

ALTER TABLE "evidence_items"
  ADD CONSTRAINT "evidence_items_claim_check" CHECK (
    "evidence_claim_valid"("state", "source_reference_ids", "has_conflict", "conflict_explanation")
  );

ALTER TABLE "evidence_revisions"
  ADD CONSTRAINT "evidence_revisions_claim_check" CHECK (
    "evidence_claim_valid"("state", "source_reference_ids", "has_conflict", "conflict_explanation")
  ),
  ADD CONSTRAINT "evidence_revisions_approval_check" CHECK (
    CASE WHEN "revision" = 1
      THEN "proposal_id" IS NULL AND "approved_by" IS NULL
      ELSE "revision" > 1 AND "proposal_id" IS NOT NULL AND "approved_by" IS NOT NULL
    END
  );

ALTER TABLE "evidence_change_proposals"
  ADD CONSTRAINT "evidence_change_proposals_claim_check" CHECK (
    "evidence_claim_valid"(
      "proposed_state", "source_reference_ids", "proposed_has_conflict", "proposed_conflict_explanation"
    )
  ),
  ADD CONSTRAINT "evidence_change_proposals_origin_check" CHECK ("origin" <> 'LEDGER_CREATED'),
  ADD CONSTRAINT "evidence_change_proposals_review_check" CHECK (
    CASE WHEN "review_status" = 'proposed'
      THEN "reviewer_id" IS NULL AND "reviewed_at" IS NULL AND "reviewer_explanation" IS NULL
      ELSE "reviewer_id" IS NOT NULL AND "reviewed_at" IS NOT NULL
    END
  );

-- Every cited reference must exist for the same workspace, candidate and requirement.
CREATE FUNCTION "check_source_references"() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (
    SELECT count(*) FROM public."source_references" r
    WHERE r."id" = ANY (NEW."source_reference_ids")
      AND r."workspace_id" = NEW."workspace_id"
      AND r."candidate_id" = NEW."candidate_id"
      AND r."requirement_id" = NEW."requirement_id"
  ) <> cardinality(NEW."source_reference_ids") THEN
    RAISE EXCEPTION 'unknown, duplicate or mismatched source reference';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "evidence_change_proposals_references"
  BEFORE INSERT ON "evidence_change_proposals"
  FOR EACH ROW EXECUTE FUNCTION "check_source_references"();

-- The ledger changes only by applying an approved proposal to the revision it was
-- written against. This holds even if application code forgets to check.
CREATE FUNCTION "require_approved_proposal"() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."revision" <> 1 OR NEW."state" <> 'missing' THEN
      RAISE EXCEPTION 'new evidence items start as missing at revision 1';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."revision" <> OLD."revision" + 1 OR NOT EXISTS (
    SELECT 1 FROM public."evidence_change_proposals" p
    WHERE p."evidence_item_id" = NEW."id"
      AND p."review_status" = 'approved'
      AND p."base_revision" = OLD."revision"
      AND p."proposed_state" = NEW."state"
      AND p."proposed_summary" = NEW."summary"
      AND p."proposed_has_conflict" = NEW."has_conflict"
      AND p."proposed_conflict_explanation" IS NOT DISTINCT FROM NEW."conflict_explanation"
      AND p."source_reference_ids" = NEW."source_reference_ids"
  ) THEN
    RAISE EXCEPTION 'evidence changes need an approved proposal';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "evidence_items_require_approval"
  BEFORE INSERT OR UPDATE ON "evidence_items"
  FOR EACH ROW EXECUTE FUNCTION "require_approved_proposal"();

-- A proposal is reviewed once, and its content never changes.
CREATE FUNCTION "protect_proposal"() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  review_columns CONSTANT TEXT[] :=
    ARRAY['review_status', 'reviewer_id', 'reviewed_at', 'reviewer_explanation'];
BEGIN
  IF OLD."review_status" <> 'proposed' THEN
    RAISE EXCEPTION 'proposal was already reviewed';
  END IF;
  IF to_jsonb(NEW) - review_columns <> to_jsonb(OLD) - review_columns THEN
    RAISE EXCEPTION 'proposal content cannot change';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "evidence_change_proposals_protect"
  BEFORE UPDATE ON "evidence_change_proposals"
  FOR EACH ROW EXECUTE FUNCTION "protect_proposal"();

-- Follow-up questions always name the note that prompted them.
ALTER TABLE "interview_questions"
  ADD CONSTRAINT "interview_questions_trigger_check" CHECK (
    ("kind" = 'FOLLOW_UP') = ("trigger_note_id" IS NOT NULL)
  );

-- History cannot be rewritten. Deleting a candidate still cascades, so personal
-- data can be removed.
CREATE FUNCTION "reject_update"() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER "evidence_revisions_append_only" BEFORE UPDATE ON "evidence_revisions"
  FOR EACH ROW EXECUTE FUNCTION "reject_update"();
CREATE TRIGGER "source_references_append_only" BEFORE UPDATE ON "source_references"
  FOR EACH ROW EXECUTE FUNCTION "reject_update"();
CREATE TRIGGER "interview_notes_append_only" BEFORE UPDATE ON "interview_notes"
  FOR EACH ROW EXECUTE FUNCTION "reject_update"();
CREATE TRIGGER "audit_events_append_only" BEFORE UPDATE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "reject_update"();

-- Supabase exposes the public schema over its REST API. With row level security
-- on and no policies, only the API server's own database role can read or write.
ALTER TABLE "workspaces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_requirements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "candidates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "source_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "source_references" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evidence_change_proposals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evidence_ledgers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evidence_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evidence_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "interview_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "interview_questions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "interview_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evaluation_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;
