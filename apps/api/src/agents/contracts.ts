import {
  boundedText,
  CandidateProfileSchema,
  EvidenceDraftSchema,
  EvidenceStateSchema,
  IdSchema,
  JobRequirementSchema,
  type FeatureOwner,
} from "@hireflow/shared";
import { z } from "zod";
import type { AgentName } from "../ai/provider.js";

export interface AgentPrompt {
  system: string;
  prompt: string;
}

/**
 * What an agent accepts and returns. Outputs are model-facing: they contain no
 * database IDs, timestamps or workspace IDs, which the service layer adds.
 */
export interface AgentContract<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  name: AgentName;
  owner: FeatureOwner;
  purpose: string;
  input: I;
  output: O;
  /** Null until the owner builds the agent. Live mode refuses to run it until then. */
  buildPrompt: ((input: z.output<I>) => AgentPrompt) | null;
}

const defineAgent = <I extends z.ZodType, O extends z.ZodType>(contract: AgentContract<I, O>) =>
  contract;

const sourceText = z.strictObject({ id: IdSchema, text: z.string().min(1).max(200_000) });
const requirements = z
  .array(
    JobRequirementSchema.pick({ id: true, label: true, description: true, importance: true }),
  )
  .min(1);
const currentEvidence = z.array(
  z.strictObject({
    requirementId: IdSchema,
    state: EvidenceStateSchema,
    summary: boundedText(2_000),
    hasConflict: z.boolean(),
    conflictExplanation: boundedText(1_000).nullable(),
  }),
);

export const jdAnalyzerAgent = defineAgent({
  name: "jd-analyzer",
  owner: "abhijit",
  purpose: "Extract discrete requirements from a job description",
  input: z.strictObject({
    jobId: IdSchema,
    title: boundedText(200),
    description: boundedText(50_000),
  }),
  output: z.strictObject({
    requirements: z
      .array(
        JobRequirementSchema.pick({
          label: true,
          description: true,
          category: true,
          importance: true,
          sourceExcerpt: true,
        }).strict(),
      )
      .max(40),
  }),
  buildPrompt: null,
});

export const resumeIntelligenceAgent = defineAgent({
  name: "resume-intelligence",
  owner: "garvit",
  purpose: "Extract a structured, source-backed profile from a resume",
  input: z.strictObject({ document: sourceText }),
  output: z.strictObject({
    displayName: boundedText(200),
    email: z.email().nullable(),
    phone: boundedText(40).nullable(),
    profile: CandidateProfileSchema,
  }),
  buildPrompt: null,
});

export const evidenceMappingAgent = defineAgent({
  name: "evidence-mapping",
  owner: "garvit",
  purpose: "Propose evidence changes from resumes and interview notes",
  input: z.strictObject({
    requirements,
    documents: z.array(sourceText),
    notes: z.array(sourceText),
    /** The approved ledger. Omit requirements from the output when nothing should change. */
    currentEvidence,
  }),
  /** Drafts only. The service verifies each passage and saves the rest as proposals. */
  output: z.strictObject({
    drafts: z.array(EvidenceDraftSchema.safeExtend({ requirementId: IdSchema })),
  }),
  buildPrompt: null,
});

export const interviewIntelligenceAgent = defineAgent({
  name: "interview-intelligence",
  owner: "abhijit",
  purpose: "Write initial and follow-up questions that explore evidence gaps",
  input: z.strictObject({
    mode: z.enum(["INITIAL", "FOLLOW_UP"]),
    count: z.number().int().min(1).max(15),
    requirements,
    currentEvidence,
    previousQuestions: z.array(z.string()),
    /** Required for follow-ups. */
    notes: z.array(sourceText),
  }),
  output: z.strictObject({
    questions: z
      .array(
        z.strictObject({
          requirementId: IdSchema,
          text: boundedText(1_000),
          rationale: boundedText(1_000),
        }),
      )
      .min(1),
  }),
  buildPrompt: null,
});

export const agentContracts = [
  jdAnalyzerAgent,
  resumeIntelligenceAgent,
  evidenceMappingAgent,
  interviewIntelligenceAgent,
] as const;
