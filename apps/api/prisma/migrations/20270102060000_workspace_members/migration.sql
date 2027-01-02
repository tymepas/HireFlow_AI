-- CreateTable
CREATE TABLE "workspace_members" (
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspace_members_pkey" PRIMARY KEY ("workspace_id","user_id")
);

-- CreateIndex
CREATE INDEX "workspace_members_user_id_idx" ON "workspace_members"("user_id");

-- AddForeignKey
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written below.
-- ---------------------------------------------------------------------------

ALTER TABLE "workspace_members" ENABLE ROW LEVEL SECURITY;

-- Replaces the version in the initial migration. It now also requires the
-- reviewer to be a member of the proposal's workspace.
CREATE OR REPLACE FUNCTION "protect_proposal"() RETURNS TRIGGER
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
  IF NEW."review_status" <> 'proposed' AND NOT EXISTS (
    SELECT 1 FROM public."workspace_members" m
    WHERE m."workspace_id" = NEW."workspace_id" AND m."user_id" = NEW."reviewer_id"
  ) THEN
    RAISE EXCEPTION 'reviewer is not a member of this workspace';
  END IF;
  RETURN NEW;
END;
$$;

-- Without this, a proposal could be inserted as already approved and skip review.
CREATE FUNCTION "require_open_proposal"() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW."review_status" <> 'proposed' THEN
    RAISE EXCEPTION 'new proposals must be open for review';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "evidence_change_proposals_start_open"
  AFTER INSERT ON "evidence_change_proposals"
  FOR EACH ROW EXECUTE FUNCTION "require_open_proposal"();
