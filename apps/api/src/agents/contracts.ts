import {
  boundedText,
  checkEvidenceClaim,
  evidenceClaimFields,
  EvidenceStateSchema,
  IdSchema,
  JobRequirementSchema,
  type FeatureOwner,
} from "@hireflow/shared";
import { z } from "zod";
import type { AgentName } from "../ai/provider.js";
import { candidateQueryPrompt } from "../prompts/candidate-query.js";
import { evidenceMappingPrompt } from "../prompts/evidence-mapping.js";
import { interviewIntelligencePrompt } from "../prompts/interview-intelligence.js";
import { jdAnalyzerPrompt } from "../prompts/jd-analyzer.js";
import { resumeIntelligencePrompt } from "../prompts/resume-intelligence.js";
import { CandidateQueryPlanSchema } from "../queries/plan.js";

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

const SourceTextSchema = z.strictObject({ id: IdSchema, text: z.string().min(1).max(200_000) });
/** An interview note, with the question it answers when there was one. */
const InterviewNoteTextSchema = SourceTextSchema.extend({
  question: z.string().nullable(),
  requirementId: IdSchema.nullable(),
});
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
  buildPrompt: jdAnalyzerPrompt,
});

/** Text copied from the source. The API looks it up and adds the page and section. */
const quotes = z.array(boundedText(2_000)).min(1).max(5);

export const ResumeExtractionSchema = z.strictObject({
  displayName: boundedText(200).nullable(),
  email: z.string().max(320).nullable(),
  phone: z.string().max(40).nullable(),
  headline: boundedText(300).nullable(),
  summary: z.strictObject({ text: boundedText(2_000), quotes }).nullable(),
  skills: z.array(z.strictObject({ name: boundedText(120), quotes })).max(60),
  experience: z
    .array(
      z.strictObject({
        title: boundedText(200),
        organization: boundedText(200),
        startDate: boundedText(40).nullable(),
        endDate: boundedText(40).nullable(),
        summary: boundedText(4_000).nullable(),
        quotes,
      }),
    )
    .max(30),
  projects: z
    .array(
      z.strictObject({
        name: boundedText(200),
        summary: boundedText(2_000).nullable(),
        quotes,
      }),
    )
    .max(30),
  education: z
    .array(
      z.strictObject({ qualification: boundedText(200), institution: boundedText(200), quotes }),
    )
    .max(15),
  certifications: z.array(z.strictObject({ name: boundedText(200), quotes })).max(30),
});
export type ResumeExtraction = z.infer<typeof ResumeExtractionSchema>;

export const resumeIntelligenceAgent = defineAgent({
  name: "resume-intelligence",
  owner: "garvit",
  purpose: "Extract a structured, source-backed profile from a resume",
  input: z.strictObject({ document: SourceTextSchema }),
  output: ResumeExtractionSchema,
  buildPrompt: resumeIntelligencePrompt,
});

export const EvidenceMappingInputSchema = z.strictObject({
  requirements,
  documents: z.array(SourceTextSchema),
  notes: z.array(InterviewNoteTextSchema),
  /** The approved ledger. Omit requirements from the output when nothing should change. */
  currentEvidence,
});
export type EvidenceMappingInput = z.infer<typeof EvidenceMappingInputSchema>;

export const EvidenceSuggestionSchema = z
  .strictObject({
    requirementId: IdSchema,
    ...evidenceClaimFields,
    sources: z.array(z.strictObject({ sourceId: IdSchema, quote: boundedText(2_000) })).max(10),
    /** Why the ledger should change. */
    reason: boundedText(1_000),
  })
  .superRefine(checkEvidenceClaim);
export type EvidenceSuggestion = z.infer<typeof EvidenceSuggestionSchema>;

export const evidenceMappingAgent = defineAgent({
  name: "evidence-mapping",
  owner: "garvit",
  purpose: "Propose evidence changes from resumes and interview notes",
  input: EvidenceMappingInputSchema,
  /** Suggestions only. The service verifies each quote and saves the rest as proposals. */
  output: z.strictObject({ suggestions: z.array(EvidenceSuggestionSchema).max(60) }),
  buildPrompt: evidenceMappingPrompt,
});

export const InterviewIntelligenceInputSchema = z.strictObject({
  mode: z.enum(["INITIAL", "FOLLOW_UP"]),
  count: z.number().int().min(1).max(15),
  /** The requirements to ask about, most important gap first. */
  requirements,
  /** Approved by a person. */
  currentEvidence,
  /** The candidate's resumes. Nobody has reviewed what they claim. */
  documents: z.array(SourceTextSchema),
  previousQuestions: z.array(z.string()),
  /** The notes to follow up. Empty for initial questions. */
  notes: z.array(InterviewNoteTextSchema),
});
export type InterviewIntelligenceInput = z.infer<typeof InterviewIntelligenceInputSchema>;

export const QuestionSuggestionSchema = z.strictObject({
  requirementId: IdSchema,
  /** The note that prompted a follow-up. Null for initial questions. */
  noteId: IdSchema.nullable(),
  text: boundedText(1_000),
  rationale: boundedText(1_000),
});
export type QuestionSuggestion = z.infer<typeof QuestionSuggestionSchema>;

export const interviewIntelligenceAgent = defineAgent({
  name: "interview-intelligence",
  owner: "garvit",
  purpose: "Write initial and follow-up questions that explore evidence gaps",
  input: InterviewIntelligenceInputSchema,
  output: z.strictObject({ questions: z.array(QuestionSuggestionSchema).max(30) }),
  buildPrompt: interviewIntelligencePrompt,
});

export const candidateQueryAgent = defineAgent({
  name: "candidate-query",
  owner: "garvit",
  purpose: "Turn a recruiter's question into a search. It never writes the answer",
  input: z.strictObject({ question: boundedText(300) }),
  output: CandidateQueryPlanSchema,
  buildPrompt: candidateQueryPrompt,
});

export const agentContracts = [
  jdAnalyzerAgent,
  resumeIntelligenceAgent,
  evidenceMappingAgent,
  interviewIntelligenceAgent,
  candidateQueryAgent,
] as const;
