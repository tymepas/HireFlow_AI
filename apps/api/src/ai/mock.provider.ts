import type { EvidenceMappingInput, InterviewIntelligenceInput } from "../agents/contracts.js";
import { mockCandidateQuery } from "./mock/candidate-query.js";
import { mockEvidenceMapping } from "./mock/evidence-mapping.js";
import { mockInterviewIntelligence } from "./mock/interview-intelligence.js";
import { mockJdAnalyzer } from "./mock/jd-analyzer.js";
import { mockResumeIntelligence } from "./mock/resume-intelligence.js";
import type { AgentName, AiProvider, StructuredRequest, StructuredResult } from "./provider.js";

/**
 * Deterministic answers without a model. Every agent applies simple rules to its
 * real input. Every result is labelled as mock output.
 */
const MOCKS: Record<AgentName, (input: never) => unknown> = {
  "resume-intelligence": (input: { document: { text: string } }) => mockResumeIntelligence(input),
  "evidence-mapping": (input: EvidenceMappingInput) => mockEvidenceMapping(input),
  "candidate-query": (input: { question: string }) => mockCandidateQuery(input),
  "jd-analyzer": (input: { description: string }) => mockJdAnalyzer(input),
  "interview-intelligence": (input: InterviewIntelligenceInput) => mockInterviewIntelligence(input),
};

export class MockProvider implements AiProvider {
  readonly mode = "mock";

  async generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
    return {
      data: request.schema.parse(MOCKS[request.agent](request.input as never)),
      meta: { mode: this.mode, model: "mock", inputTokens: 0, outputTokens: 0 },
    };
  }
}
