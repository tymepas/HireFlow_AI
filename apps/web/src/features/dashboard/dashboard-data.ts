import type {
  AuditEntityType,
  AuditEvent,
  Candidate,
  EvidenceChangeProposal,
  InterviewListItem,
  Job,
  JobDetail,
} from "@hireflow/shared";
import { awaitsApproval, statusOf } from "@/features/jobs/analyze-job";

/** The most that one list request returns. */
export const PAGE_LIMIT = 100;
/** Only a job's own page says whether it has requirements, so each draft takes a request. */
export const MAX_DRAFTS_CHECKED = 10;
export const MAX_ITEMS_PER_GROUP = 3;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** No endpoint returns totals. When there are more pages, a number is only a lower limit. */
export function countIn<T>(page: Page<T>, matches: (item: T) => boolean = () => true) {
  const count = page.items.filter(matches).length;
  const isPartial = page.nextCursor !== null;
  return { count, isPartial, text: atLeast(count, isPartial) };
}
const atLeast = (count: number, isPartial: boolean) =>
  isPartial && count > 0 ? `${count}+` : String(count);

export const isReady = (job: Job) => statusOf(job) === "READY";
/** Created, and without notes yet. The API has no interview dates. */
export const isPlanned = ({ status }: InterviewListItem) => status === "PLANNED";

/** The newest drafts, and how many older ones are left out. */
export function draftsToCheck(jobs: readonly Job[]) {
  const drafts = jobs.filter(({ status }) => status === "DRAFT");
  return {
    checked: drafts.slice(0, MAX_DRAFTS_CHECKED),
    unchecked: Math.max(0, drafts.length - MAX_DRAFTS_CHECKED),
  };
}

export interface AttentionItem {
  key: string;
  title: string;
  detail: string;
  href: string;
  action: string;
  /** Completes `action` for screen readers, because several links can have the same words. */
  subject: string;
}
export interface AttentionGroup {
  id: string;
  heading: string;
  /** Includes the items that are not shown. With a "+" when not everything was checked. */
  count: string;
  items: AttentionItem[];
  /** Where to find the items that are not shown. Null when all are. */
  more: { text: string; href: string } | null;
}

/** What could be loaded. Null means that it could not be, so nothing is said about it. */
export interface AttentionSources {
  jobs: Page<Job> | null;
  drafts: JobDetail[] | null;
  candidates: Page<Candidate> | null;
  interviews: Page<InterviewListItem> | null;
  proposals: Page<EvidenceChangeProposal> | null;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function group(
  id: string,
  heading: string,
  items: AttentionItem[],
  list: { name: string; href: string },
  isPartial: boolean,
  count = items.length,
): AttentionGroup[] {
  if (items.length === 0) return [];
  const hidden = items.length - MAX_ITEMS_PER_GROUP;
  return [
    {
      id,
      heading,
      count: atLeast(count, isPartial),
      items: items.slice(0, MAX_ITEMS_PER_GROUP),
      more: hidden > 0 ? { text: `${atLeast(hidden, isPartial)} more in ${list.name}`, href: list.href } : null,
    },
  ];
}

const JOBS = { name: "Jobs", href: "/jobs" };
const CANDIDATES = { name: "Candidates", href: "/candidates" };
const INTERVIEWS = { name: "Interviews", href: "/interviews" };

/** One item per candidate, because that is where suggestions are reviewed. */
export function proposalItems(
  proposals: readonly EvidenceChangeProposal[],
  candidates: readonly Candidate[],
  interviews: readonly InterviewListItem[],
): AttentionItem[] {
  const names = new Map([
    ...interviews.map((item) => [item.candidateId, item.candidateName] as const),
    ...candidates.map((item) => [item.id, item.displayName] as const),
  ]);
  // A proposal names its ledger but not its job. Only an interview connects the two here.
  const jobOf = new Map(interviews.map(({ ledgerId, jobId }) => [ledgerId, jobId]));
  const byCandidate = new Map<string, EvidenceChangeProposal[]>();
  for (const proposal of proposals) {
    byCandidate.set(proposal.candidateId, [
      ...(byCandidate.get(proposal.candidateId) ?? []),
      proposal,
    ]);
  }
  return [...byCandidate].map(([candidateId, open]) => {
    const name = names.get(candidateId) ?? "a candidate";
    const fromNotes = open.filter(({ origin }) => origin === "INTERVIEW_UPDATE").length;
    const jobId = open.map(({ ledgerId }) => jobOf.get(ledgerId)).find(Boolean);
    return {
      key: candidateId,
      title: `Review evidence for ${name}`,
      detail:
        plural(open.length, "suggested change", "suggested changes") +
        (fromNotes > 0 ? `, ${fromNotes} from interview notes` : ""),
      // Without a job, the candidate's page opens their first one and lets people switch.
      href: `/candidates/${candidateId}${jobId ? `?job=${jobId}` : ""}`,
      action: "Review changes",
      subject: `for ${name}`,
    };
  });
}

/** Everything that waits for a recruiter, in the order of the hiring workflow. */
export function attentionGroups(sources: AttentionSources): AttentionGroup[] {
  const jobs = sources.jobs?.items ?? [];
  const drafts = sources.drafts ?? [];
  const candidates = sources.candidates?.items ?? [];
  const interviews = sources.interviews?.items ?? [];
  const { proposals } = sources;
  const planned = interviews.filter(isPlanned).length;
  const isCut = (page: Page<unknown> | null) => page !== null && page.nextCursor !== null;
  const someJobsUnchecked = isCut(sources.jobs) || draftsToCheck(jobs).unchecked > 0;

  return [
    ...group(
      "approve",
      "Requirements awaiting approval",
      drafts.filter(awaitsApproval).map(({ job, requirements }) => ({
        key: job.id,
        title: job.title,
        detail: `${plural(requirements.length, "requirement", "requirements")} found. Resumes can be added once you approve.`,
        href: `/jobs/${job.id}`,
        action: "Review requirements",
        subject: `for ${job.title}`,
      })),
      JOBS,
      someJobsUnchecked,
    ),
    ...group(
      "proposals",
      "Suggested evidence changes",
      proposalItems(proposals?.items ?? [], candidates, interviews),
      CANDIDATES,
      isCut(proposals),
      proposals?.items.length,
    ),
    ...group(
      "upcoming",
      "Upcoming interviews",
      planned > 0
        ? [
            {
              key: "planned",
              title: isCut(sources.interviews)
                ? `At least ${plural(planned, "interview has", "interviews have")} not started`
                : `${plural(planned, "interview has", "interviews have")} not started`,
              detail: "Prepare the questions before you meet the candidate.",
              href: "/interviews",
              action: "Open interviews",
              subject: "",
            },
          ]
        : [],
      INTERVIEWS,
      isCut(sources.interviews),
      planned,
    ),
    ...group(
      "in-progress",
      "Interviews without a report",
      interviews
        .filter(({ status }) => status === "IN_PROGRESS")
        .map((interview) => ({
          key: interview.id,
          title: `${interview.candidateName}: ${interview.title}`,
          detail: `${interview.jobTitle}. Notes were added, but no report is saved.`,
          href: `/interviews/${interview.id}`,
          action: "Continue interview",
          subject: `with ${interview.candidateName}`,
        })),
      INTERVIEWS,
      isCut(sources.interviews),
    ),
    ...group(
      "analyze",
      "Job descriptions to analyze",
      [
        ...jobs
          .filter((job) => statusOf(job) === "FAILED")
          .map((job) => ({ job, detail: "The last analysis failed." })),
        ...drafts
          .filter(({ job, requirements }) => job.status === "DRAFT" && requirements.length === 0)
          .map(({ job }) => ({ job, detail: "It has no requirements yet." })),
      ].map(({ job, detail }) => ({
        key: job.id,
        title: job.title,
        detail,
        href: `/jobs/${job.id}`,
        action: "Open job",
        subject: job.title,
      })),
      JOBS,
      someJobsUnchecked,
    ),
    ...group(
      "resumes",
      "Resumes to read",
      candidates
        .filter(({ status }) => status !== "READY")
        .map(({ id, displayName, status }) => ({
          key: id,
          title: displayName,
          detail: status === "FAILED" ? "The resume could not be read." : "The resume has not been read yet.",
          href: `/candidates/${id}`,
          action: "Open candidate",
          subject: displayName,
        })),
      CANDIDATES,
      isCut(sources.candidates),
    ),
  ];
}

/** What an event is about, in general words. */
export const ENTITY_LABEL: Record<AuditEntityType, string> = {
  JOB: "Job",
  CANDIDATE: "Candidate",
  SOURCE_DOCUMENT: "Document",
  EVIDENCE_LEDGER: "Evidence",
  EVIDENCE_ITEM: "Evidence",
  EVIDENCE_PROPOSAL: "Evidence",
  INTERVIEW_SESSION: "Interview",
  INTERVIEW_NOTE: "Interview",
  EVALUATION_REPORT: "Report",
};

/** The job an event belongs to, if it is among the loaded ones. Never a candidate's name. */
export function eventJobTitle(
  { entityType, entityId }: Pick<AuditEvent, "entityType" | "entityId">,
  jobs: readonly Job[],
  interviews: readonly InterviewListItem[],
): string | null {
  if (entityType === "JOB") return jobs.find(({ id }) => id === entityId)?.title ?? null;
  if (entityType === "INTERVIEW_SESSION") {
    return interviews.find(({ id }) => id === entityId)?.jobTitle ?? null;
  }
  return null;
}
