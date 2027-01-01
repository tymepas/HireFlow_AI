import * as shared from "@hireflow/shared";
import { expect, it } from "vitest";
import * as prismaEnums from "../src/generated/prisma/enums.js";

const pairs = {
  JobStatus: shared.JobStatusSchema,
  RequirementCategory: shared.RequirementCategorySchema,
  RequirementImportance: shared.RequirementImportanceSchema,
  CandidateStatus: shared.CandidateStatusSchema,
  SourceDocumentKind: shared.SourceDocumentKindSchema,
  SourceDocumentStatus: shared.SourceDocumentStatusSchema,
  SourceType: shared.SourceTypeSchema,
  EvidenceState: shared.EvidenceStateSchema,
  ReviewStatus: shared.ReviewStatusSchema,
  EvidenceOrigin: shared.EvidenceOriginSchema,
  InterviewSessionStatus: shared.InterviewSessionStatusSchema,
  InterviewQuestionKind: shared.InterviewQuestionKindSchema,
  AuditActorType: shared.AuditActorTypeSchema,
  AuditAction: shared.AuditActionSchema,
  AuditEntityType: shared.AuditEntityTypeSchema,
};

it("covers every Prisma enum", () => {
  expect(Object.keys(pairs).sort()).toEqual(Object.keys(prismaEnums).sort());
});

it.each(Object.entries(pairs))("%s matches the shared schema", (name, schema) => {
  const values = Object.values(prismaEnums[name as keyof typeof prismaEnums]);
  expect(values.sort()).toEqual([...schema.options].sort());
});
