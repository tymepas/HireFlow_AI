import type { SourcePassage, SourceReference } from "@hireflow/shared";
import {
  candidateFixture,
  interviewQuestionFixtures,
  requirementFixtures,
  resumeProposalFixtures,
} from "@hireflow/shared/fixtures";
import type { AgentName, AiProvider, StructuredRequest, StructuredResult } from "./provider.js";

/** A model returns passages without IDs. The API assigns those after verification. */
const toPassage = ({
  id: _id,
  workspaceId: _workspaceId,
  candidateId: _candidateId,
  requirementId: _requirementId,
  createdAt: _createdAt,
  ...passage
}: SourceReference): SourcePassage => passage;

/**
 * Fixed synthetic answers. They ignore the input and always describe the
 * @hireflow/shared fixtures, so they show shapes and wiring, not AI quality.
 */
const MOCK_OUTPUTS: Record<AgentName, unknown> = {
  "jd-analyzer": {
    requirements: requirementFixtures.map(
      ({ label, description, category, importance, sourceExcerpt }) => ({
        label,
        description,
        category,
        importance,
        sourceExcerpt,
      }),
    ),
  },
  "resume-intelligence": {
    displayName: candidateFixture.displayName,
    email: candidateFixture.email,
    phone: candidateFixture.phone,
    profile: candidateFixture.profile,
  },
  "evidence-mapping": {
    drafts: resumeProposalFixtures.map(({ requirementId, proposed, reason }) => ({
      requirementId,
      ...proposed,
      sources: proposed.sources.map(toPassage),
      reason,
    })),
  },
  "interview-intelligence": {
    questions: interviewQuestionFixtures
      .filter((question) => question.kind === "INITIAL")
      .map(({ requirementId, text, rationale }) => ({ requirementId, text, rationale })),
  },
};

export class MockProvider implements AiProvider {
  readonly mode = "mock";

  async generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
    return {
      data: request.schema.parse(structuredClone(MOCK_OUTPUTS[request.agent])),
      meta: { mode: this.mode, model: "mock", inputTokens: 0, outputTokens: 0 },
    };
  }
}
