/**
 * Deterministic synthetic data. Every person, company and document here is
 * invented. Fixtures let each feature be built before its API exists; they are
 * not evidence that an agent or endpoint works.
 */
import type {
  AuditEvent,
  Candidate,
  CandidateDetail,
  CandidateQueryResponse,
  CurrentUser,
  EvaluationReport,
  EvidenceChangeProposal,
  EvidenceItem,
  EvidenceLedger,
  EvidenceRevision,
  InterviewDetail,
  InterviewNote,
  InterviewQuestion,
  InterviewSession,
  Job,
  JobDetail,
  JobRequirement,
  MapEvidenceResponse,
  SourceDocument,
  SourcePassage,
  SourceReference,
  Workspace,
} from "../index.js";

/** Readable, valid UUIDs: `id(3, 1)` is always the same value. */
const id = (entity: number, n: number) =>
  `${entity.toString(16).padStart(8, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const T0 = "2027-01-02T09:00:00.000Z";
const T1 = "2027-01-02T10:00:00.000Z";
const T2 = "2027-01-02T11:00:00.000Z";
const created = { createdAt: T0, updatedAt: T0 };

export const fixtureIds = {
  workspace: id(1, 1),
  otherWorkspace: id(1, 2),
  job: id(2, 1),
  requirements: {
    typescript: id(3, 1),
    postgres: id(3, 2),
    leadership: id(3, 3),
    kubernetes: id(3, 4),
    experience: id(3, 5),
  },
  candidate: id(4, 1),
  resume: id(5, 1),
  ledger: id(6, 1),
  evidence: {
    typescript: id(7, 1),
    postgres: id(7, 2),
    leadership: id(7, 3),
    kubernetes: id(7, 4),
    experience: id(7, 5),
  },
  proposals: {
    typescript: id(14, 1),
    postgres: id(14, 2),
    leadership: id(14, 3),
    experience: id(14, 5),
    kubernetes: id(14, 4),
    rejected: id(14, 6),
  },
  reviewer: id(16, 1),
  session: id(9, 1),
  questions: { kubernetes: id(10, 1), experience: id(10, 2), followUp: id(10, 3) },
  note: id(11, 1),
  report: id(12, 1),
} as const;

const ws = { workspaceId: fixtureIds.workspace };

export const workspaceFixture: Workspace = {
  id: fixtureIds.workspace,
  name: "Northwind Demo Workspace",
  slug: "northwind-demo",
  ...created,
};

export const currentUserFixture: CurrentUser = {
  user: { id: fixtureIds.reviewer, email: "recruiter@example.com" },
  workspaces: [workspaceFixture],
};

export const jobDescriptionText = `Senior Backend Engineer, Northwind Demo Labs

Required
- Strong TypeScript experience building production APIs.
- Hands-on PostgreSQL schema design.
- At least five years of professional backend experience.

Preferred
- Experience mentoring or leading other engineers.
- Experience running services on Kubernetes.`;

export const resumeText = `Asha Example
asha@example.com

Summary: Backend engineer with 6 years of professional experience.

Experience
Backend Engineer, Example Payments (Jan 2023 - Present)
- Built and maintained TypeScript APIs serving 40 internal teams.
- Wrote reporting queries in PostgreSQL.
Software Developer, Sample Logistics (Jun 2022 - Dec 2022)
- Helped onboard new team members.

Education
BSc Computer Science, Placeholder University`;

export const jobFixture: Job = {
  id: fixtureIds.job,
  ...ws,
  title: "Senior Backend Engineer",
  department: "Engineering",
  location: "Remote",
  description: jobDescriptionText,
  status: "READY",
  ...created,
};

const requirement = (
  key: keyof typeof fixtureIds.requirements,
  position: number,
  rest: Pick<
    JobRequirement,
    "label" | "description" | "category" | "importance" | "sourceExcerpt"
  >,
): JobRequirement => ({
  id: fixtureIds.requirements[key],
  ...ws,
  jobId: fixtureIds.job,
  position,
  ...rest,
  ...created,
});

export const requirementFixtures: JobRequirement[] = [
  requirement("typescript", 0, {
    label: "TypeScript APIs",
    description: "Has built production APIs in TypeScript.",
    category: "SKILL",
    importance: "REQUIRED",
    sourceExcerpt: "Strong TypeScript experience building production APIs.",
  }),
  requirement("postgres", 1, {
    label: "PostgreSQL schema design",
    description: "Has designed PostgreSQL schemas.",
    category: "SKILL",
    importance: "REQUIRED",
    sourceExcerpt: "Hands-on PostgreSQL schema design.",
  }),
  requirement("experience", 2, {
    label: "Five years of backend experience",
    description: "Has at least five years of professional backend experience.",
    category: "EXPERIENCE",
    importance: "REQUIRED",
    sourceExcerpt: "At least five years of professional backend experience.",
  }),
  requirement("leadership", 3, {
    label: "Mentoring or leadership",
    description: "Has mentored or led other engineers.",
    category: "EXPERIENCE",
    importance: "PREFERRED",
    sourceExcerpt: "Experience mentoring or leading other engineers.",
  }),
  requirement("kubernetes", 4, {
    label: "Kubernetes operations",
    description: "Has run services on Kubernetes.",
    category: "SKILL",
    importance: "PREFERRED",
    sourceExcerpt: "Experience running services on Kubernetes.",
  }),
];

export const jobDetailFixture: JobDetail = { job: jobFixture, requirements: requirementFixtures };

const fromResume = (section: string, passage: string): SourcePassage => ({
  sourceType: "resume",
  sourceDocumentId: fixtureIds.resume,
  interviewNoteId: null,
  page: null,
  section,
  passage,
});

export const candidateFixture: Candidate = {
  id: fixtureIds.candidate,
  ...ws,
  displayName: "Asha Example",
  email: "asha@example.com",
  phone: null,
  status: "READY",
  profile: {
    headline: null,
    summary: {
      text: "Backend engineer with 6 years of professional experience.",
      sources: [
        fromResume("Summary", "Backend engineer with 6 years of professional experience."),
      ],
    },
    skills: [
      {
        name: "TypeScript",
        sources: [fromResume("Experience", "Built and maintained TypeScript APIs serving 40 internal teams.")],
      },
      {
        name: "PostgreSQL",
        sources: [fromResume("Experience", "Wrote reporting queries in PostgreSQL.")],
      },
    ],
    experience: [
      {
        title: "Backend Engineer",
        organization: "Example Payments",
        startDate: "Jan 2023",
        endDate: "Present",
        summary: "Built TypeScript APIs and wrote PostgreSQL reporting queries.",
        sources: [fromResume("Experience", "Backend Engineer, Example Payments (Jan 2023 - Present)")],
      },
      {
        title: "Software Developer",
        organization: "Sample Logistics",
        startDate: "Jun 2022",
        endDate: "Dec 2022",
        summary: "Helped onboard new team members.",
        sources: [fromResume("Experience", "Software Developer, Sample Logistics (Jun 2022 - Dec 2022)")],
      },
    ],
    projects: [],
    education: [
      {
        qualification: "BSc Computer Science",
        institution: "Placeholder University",
        sources: [fromResume("Education", "BSc Computer Science, Placeholder University")],
      },
    ],
    certifications: [],
  },
  ...created,
};

export const resumeDocumentFixture: SourceDocument = {
  id: fixtureIds.resume,
  ...ws,
  kind: "RESUME",
  jobId: null,
  candidateId: fixtureIds.candidate,
  fileName: "asha-example-resume.txt",
  mimeType: "text/plain",
  sizeBytes: 612,
  sha256: "a".repeat(64),
  status: "READY",
  ...created,
};

export const candidateDetailFixture: CandidateDetail = {
  candidate: candidateFixture,
  documents: [resumeDocumentFixture],
  jobs: [{ jobId: fixtureIds.job, title: jobFixture.title }],
};

type RequirementKey = keyof typeof fixtureIds.requirements;

const reference = (n: number, key: RequirementKey, passage: SourcePassage): SourceReference => ({
  ...passage,
  id: id(15, n),
  ...ws,
  candidateId: fixtureIds.candidate,
  requirementId: fixtureIds.requirements[key],
  createdAt: T0,
});

const noConflict = { hasConflict: false, conflictExplanation: null };

/** What resume mapping proposes. There is no proposal for Kubernetes: nothing was found. */
const mapped = {
  typescript: {
    state: "supported",
    summary: "The resume describes building and maintaining TypeScript APIs.",
    ...noConflict,
    sources: [
      reference(
        1,
        "typescript",
        fromResume("Experience", "Built and maintained TypeScript APIs serving 40 internal teams."),
      ),
    ],
  },
  postgres: {
    state: "partial",
    summary: "The resume mentions PostgreSQL queries but not schema design.",
    ...noConflict,
    sources: [
      reference(2, "postgres", fromResume("Experience", "Wrote reporting queries in PostgreSQL.")),
    ],
  },
  experience: {
    state: "unclear",
    summary: "The total length of backend experience cannot be confirmed.",
    hasConflict: true,
    conflictExplanation: "The summary states 6 years, but the listed roles start in June 2022.",
    sources: [
      reference(
        3,
        "experience",
        fromResume("Summary", "Backend engineer with 6 years of professional experience."),
      ),
      reference(
        4,
        "experience",
        fromResume("Experience", "Software Developer, Sample Logistics (Jun 2022 - Dec 2022)"),
      ),
    ],
  },
  leadership: {
    state: "unclear",
    summary: "Onboarding is mentioned, but the candidate's role in it is not described.",
    ...noConflict,
    sources: [
      reference(5, "leadership", fromResume("Experience", "Helped onboard new team members.")),
    ],
  },
} satisfies Partial<Record<RequirementKey, EvidenceChangeProposal["proposed"]>>;
type MappedKey = keyof typeof mapped;
const mappedKeys: MappedKey[] = ["typescript", "postgres", "experience", "leadership"];

const emptyEvidence = {
  state: "missing" as const,
  summary: "No evidence has been approved for this requirement yet.",
  ...noConflict,
  sources: [],
};

const emptyItem = (key: RequirementKey): EvidenceItem => ({
  id: fixtureIds.evidence[key],
  ...ws,
  ledgerId: fixtureIds.ledger,
  candidateId: fixtureIds.candidate,
  requirementId: fixtureIds.requirements[key],
  revision: 1,
  ...emptyEvidence,
  origin: "LEDGER_CREATED",
  ...created,
});

/** A new ledger: every item is missing until a person approves evidence for it. */
export const newLedgerFixture: EvidenceLedger = {
  id: fixtureIds.ledger,
  ...ws,
  jobId: fixtureIds.job,
  candidateId: fixtureIds.candidate,
  version: 1,
  items: [...mappedKeys, "kubernetes" as const].map(emptyItem),
  ...created,
};

const openReview = {
  reviewStatus: "proposed" as const,
  reviewerId: null,
  reviewedAt: null,
  reviewerExplanation: null,
};

/** Awaiting review. Based on newLedgerFixture. */
export const resumeProposalFixtures: EvidenceChangeProposal[] = mappedKeys.map((key) => ({
  id: fixtureIds.proposals[key],
  ...ws,
  ledgerId: fixtureIds.ledger,
  evidenceItemId: fixtureIds.evidence[key],
  candidateId: fixtureIds.candidate,
  requirementId: fixtureIds.requirements[key],
  baseRevision: 1,
  baseLedgerVersion: 1,
  existingState: "missing",
  proposed: mapped[key],
  reason: "Found in the resume",
  origin: "RESUME_MAPPING",
  proposedAt: T0,
  ...openReview,
}));

export const mapEvidenceFixture: MapEvidenceResponse = {
  ledger: newLedgerFixture,
  proposals: resumeProposalFixtures,
  discarded: 0,
};

/** After a recruiter approved all four resume proposals. Kubernetes is still missing. */
export const ledgerFixture: EvidenceLedger = {
  ...newLedgerFixture,
  version: 1 + mappedKeys.length,
  items: [
    ...mappedKeys.map((key) => ({
      ...emptyItem(key),
      ...mapped[key],
      revision: 2,
      origin: "RESUME_MAPPING" as const,
    })),
    emptyItem("kubernetes"),
  ],
};

export const interviewSessionFixture: InterviewSession = {
  id: fixtureIds.session,
  ...ws,
  ledgerId: fixtureIds.ledger,
  jobId: fixtureIds.job,
  candidateId: fixtureIds.candidate,
  title: "Technical interview",
  status: "IN_PROGRESS",
  createdAt: T0,
  updatedAt: T1,
};

export const interviewNoteFixture: InterviewNote = {
  id: fixtureIds.note,
  ...ws,
  sessionId: fixtureIds.session,
  questionId: fixtureIds.questions.kubernetes,
  text: "Deployed two services to a managed Kubernetes cluster last year. Did not manage the cluster itself.",
  createdAt: T1,
};

export const interviewQuestionFixtures: InterviewQuestion[] = [
  {
    id: fixtureIds.questions.kubernetes,
    ...ws,
    sessionId: fixtureIds.session,
    kind: "INITIAL",
    requirementId: fixtureIds.requirements.kubernetes,
    triggerNoteId: null,
    text: "Have you worked with Kubernetes? If so, what were you responsible for?",
    rationale: "The resume does not mention Kubernetes.",
    position: 0,
    createdAt: T0,
  },
  {
    id: fixtureIds.questions.experience,
    ...ws,
    sessionId: fixtureIds.session,
    kind: "INITIAL",
    requirementId: fixtureIds.requirements.experience,
    triggerNoteId: null,
    text: "Could you walk me through your backend roles, including any before June 2022?",
    rationale: "The stated years and the listed roles differ.",
    position: 1,
    createdAt: T0,
  },
  {
    id: fixtureIds.questions.followUp,
    ...ws,
    sessionId: fixtureIds.session,
    kind: "FOLLOW_UP",
    requirementId: fixtureIds.requirements.kubernetes,
    triggerNoteId: fixtureIds.note,
    text: "When one of those deployments failed, how did you find the cause?",
    rationale: "The note covers deployment but not troubleshooting.",
    position: 2,
    createdAt: T1,
  },
];

export const interviewDetailFixture: InterviewDetail = {
  session: interviewSessionFixture,
  candidateName: candidateFixture.displayName,
  jobTitle: jobFixture.title,
  questions: interviewQuestionFixtures,
  notes: [interviewNoteFixture],
  reports: [],
};

/** Awaiting review. Made from the interview note and based on ledgerFixture. */
export const interviewProposalFixture: EvidenceChangeProposal = {
  id: fixtureIds.proposals.kubernetes,
  ...ws,
  ledgerId: fixtureIds.ledger,
  evidenceItemId: fixtureIds.evidence.kubernetes,
  candidateId: fixtureIds.candidate,
  requirementId: fixtureIds.requirements.kubernetes,
  baseRevision: 1,
  baseLedgerVersion: ledgerFixture.version,
  existingState: "missing",
  proposed: {
    state: "partial",
    summary: "The candidate described deploying services, but not operating a cluster.",
    ...noConflict,
    sources: [
      {
        ...reference(6, "kubernetes", {
          sourceType: "interview_note",
          sourceDocumentId: null,
          interviewNoteId: fixtureIds.note,
          page: null,
          section: null,
          passage: "Deployed two services to a managed Kubernetes cluster last year.",
        }),
        createdAt: T1,
      },
    ],
  },
  reason: "The interview note describes Kubernetes deployments",
  origin: "INTERVIEW_UPDATE",
  proposedAt: T1,
  ...openReview,
};

export const approvedProposalFixture: EvidenceChangeProposal = {
  ...interviewProposalFixture,
  reviewStatus: "approved",
  reviewerId: fixtureIds.reviewer,
  reviewedAt: T2,
  reviewerExplanation: null,
};

/** An overreaching suggestion. Rejecting it left the leadership evidence as it was. */
export const rejectedProposalFixture: EvidenceChangeProposal = {
  ...interviewProposalFixture,
  id: fixtureIds.proposals.rejected,
  evidenceItemId: fixtureIds.evidence.leadership,
  requirementId: fixtureIds.requirements.leadership,
  baseRevision: 2,
  existingState: "unclear",
  proposed: { ...mapped.leadership, state: "supported", summary: "The candidate led onboarding." },
  reason: "The resume mentions onboarding",
  origin: "RESUME_MAPPING",
  reviewStatus: "rejected",
  reviewerId: fixtureIds.reviewer,
  reviewedAt: T2,
  reviewerExplanation: "The resume says helped, not led.",
};

/** After interviewProposalFixture was approved. */
export const ledgerAfterInterviewFixture: EvidenceLedger = {
  ...ledgerFixture,
  version: ledgerFixture.version + 1,
  updatedAt: T2,
  items: ledgerFixture.items.map((item) =>
    item.id === fixtureIds.evidence.kubernetes
      ? {
          ...item,
          ...interviewProposalFixture.proposed,
          revision: 2,
          origin: "INTERVIEW_UPDATE" as const,
          updatedAt: T2,
        }
      : item,
  ),
};

/** The Kubernetes item before and after approval. Both revisions are kept. */
export const evidenceHistoryFixture: EvidenceRevision[] = [
  {
    id: id(8, 1),
    ...ws,
    evidenceItemId: fixtureIds.evidence.kubernetes,
    revision: 1,
    ...emptyEvidence,
    origin: "LEDGER_CREATED",
    reason: "Ledger created",
    proposalId: null,
    approvedBy: null,
    createdAt: T0,
  },
  {
    id: id(8, 2),
    ...ws,
    evidenceItemId: fixtureIds.evidence.kubernetes,
    revision: 2,
    ...interviewProposalFixture.proposed,
    origin: "INTERVIEW_UPDATE",
    reason: interviewProposalFixture.reason,
    proposalId: fixtureIds.proposals.kubernetes,
    approvedBy: fixtureIds.reviewer,
    createdAt: T2,
  },
];

export const reportFixture: EvaluationReport = {
  id: fixtureIds.report,
  ...ws,
  sessionId: fixtureIds.session,
  ledgerId: fixtureIds.ledger,
  ledgerVersion: ledgerAfterInterviewFixture.version,
  summary:
    "One requirement is supported, two are partly supported and two are unclear. One has conflicting sources.",
  requirements: ledgerAfterInterviewFixture.items.map((item) => ({
    requirementId: item.requirementId,
    state: item.state,
    summary: item.summary,
    hasConflict: item.hasConflict,
    conflictExplanation: item.conflictExplanation,
    sources: item.sources,
  })),
  openQuestions: ["Which backend roles came before June 2022?"],
  createdAt: T2,
};

export const candidateQueryFixture: CandidateQueryResponse = {
  outcome: "ANSWERED",
  answer: "1 candidate matches TypeScript.",
  matches: [
    {
      candidateId: fixtureIds.candidate,
      displayName: "Asha Example",
      findings: [
        {
          basis: "APPROVED_LEDGER",
          requirement: {
            id: fixtureIds.requirements.typescript,
            label: "TypeScript APIs",
            jobId: fixtureIds.job,
            jobTitle: jobFixture.title,
          },
          state: "supported",
          hasConflict: false,
          text: "The resume describes building and maintaining TypeScript APIs.",
          sources: [
            fromResume(
              "Experience",
              "Built and maintained TypeScript APIs serving 40 internal teams.",
            ),
          ],
        },
      ],
    },
  ],
  limitations: ["No mention does not mean that a candidate lacks the ability."],
  suggestedQuestions: ["Which evidence items have conflicts?"],
  interpretedBy: "RULES",
};

export const auditEventFixtures: AuditEvent[] = [
  {
    id: id(13, 2),
    ...ws,
    actorType: "RECRUITER",
    actorId: fixtureIds.reviewer,
    actorName: null,
    action: "EVIDENCE_PROPOSAL_APPROVED",
    entityType: "EVIDENCE_PROPOSAL",
    entityId: fixtureIds.proposals.kubernetes,
    summary: "Evidence changed from missing to partial",
    requestId: "fixture-request-3",
    createdAt: T2,
  },
  {
    id: id(13, 3),
    ...ws,
    actorType: "AGENT",
    actorId: null,
    actorName: "evidence-mapping",
    action: "EVIDENCE_PROPOSED",
    entityType: "EVIDENCE_PROPOSAL",
    entityId: fixtureIds.proposals.kubernetes,
    summary: "Proposed changing evidence from missing to partial",
    requestId: "fixture-request-2",
    createdAt: T1,
  },
  {
    id: id(13, 1),
    ...ws,
    actorType: "RECRUITER",
    actorId: fixtureIds.reviewer,
    actorName: null,
    action: "JOB_CREATED",
    entityType: "JOB",
    entityId: fixtureIds.job,
    summary: "Job created",
    requestId: "fixture-request-1",
    createdAt: T0,
  },
];
