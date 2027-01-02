import { interviewQuestionFixtures, requirementFixtures } from "@hireflow/shared/fixtures";
import type { EvidenceMappingInput } from "../agents/contracts.js";
import { mockCandidateQuery } from "./mock/candidate-query.js";
import { mockEvidenceMapping } from "./mock/evidence-mapping.js";
import { mockResumeIntelligence } from "./mock/resume-intelligence.js";
import type { AgentName, AiProvider, StructuredRequest, StructuredResult } from "./provider.js";

/**
 * Deterministic answers without a model. The resume, evidence and question
 * agents apply simple rules to their real input. The other two still return fixed
 * fixtures that ignore it. Every result is labelled as mock output.
 */
const MOCKS: Record<AgentName, (input: never) => unknown> = {
  "resume-intelligence": (input: { document: { text: string } }) => mockResumeIntelligence(input),
  "evidence-mapping": (input: EvidenceMappingInput) => mockEvidenceMapping(input),
  "candidate-query": (input: { question: string }) => mockCandidateQuery(input),
  "jd-analyzer": () => ({
    requirements: requirementFixtures.map(
      ({ label, description, category, importance, sourceExcerpt }) => ({
        label,
        description,
        category,
        importance,
        sourceExcerpt,
      }),
    ),
  }),
  "interview-intelligence": () => ({
    questions: interviewQuestionFixtures
      .filter((question) => question.kind === "INITIAL")
      .map(({ requirementId, text, rationale }) => ({ requirementId, text, rationale })),
  }),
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
