import type { InterviewListItem, Job, JobDetail } from "@hireflow/shared";
import {
  candidateFixture,
  interviewProposalFixture,
  interviewSessionFixture,
  jobFixture,
  requirementFixtures,
  resumeProposalFixtures,
} from "@hireflow/shared/fixtures";
import { describe, expect, it } from "vitest";
import {
  attentionGroups,
  countIn,
  draftsToCheck,
  eventJobTitle,
  isPlanned,
  isReady,
  MAX_DRAFTS_CHECKED,
  proposalItems,
  type AttentionSources,
} from "@/features/dashboard/dashboard-data";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const page = <T>(items: T[], nextCursor: string | null = null) => ({ items, nextCursor });
const job = (n: number, changes: Partial<Job> = {}): Job => ({
  ...jobFixture,
  id: uuid(n),
  title: `Job ${n}`,
  ...changes,
});
const draft = (n: number, requirements = requirementFixtures): JobDetail => ({
  job: job(n, { status: "DRAFT" }),
  requirements,
});
const interview = (n: number, changes: Partial<InterviewListItem> = {}): InterviewListItem => ({
  ...interviewSessionFixture,
  id: uuid(n),
  candidateName: "Asha Example",
  jobTitle: "Senior Backend Engineer",
  status: "PLANNED",
  ...changes,
});
const nothing: AttentionSources = {
  jobs: page([]),
  drafts: [],
  candidates: page([]),
  interviews: page([]),
  proposals: page([]),
};
const ids = (sources: Partial<AttentionSources>) =>
  attentionGroups({ ...nothing, ...sources }).map(({ id }) => id);

describe("countIn", () => {
  it("counts a complete list exactly", () => {
    const jobs = page([job(1), job(2, { status: "DRAFT" }), job(3, { status: "ARCHIVED" })]);
    expect(countIn(jobs).text).toBe("3");
    expect(countIn(jobs, isReady)).toEqual({ count: 1, isPartial: false, text: "1" });
  });

  it("marks the count of an incomplete list as a lower limit", () => {
    const jobs = page([job(1), job(2, { status: "DRAFT" })], uuid(2));
    expect(countIn(jobs, isReady)).toEqual({ count: 1, isPartial: true, text: "1+" });
    expect(countIn(jobs, () => false)).toEqual({ count: 0, isPartial: true, text: "0" });
  });

  it("counts only interviews that have not started as upcoming", () => {
    const interviews = page([
      interview(1),
      interview(2, { status: "IN_PROGRESS" }),
      interview(3, { status: "COMPLETED" }),
    ]);
    expect(countIn(interviews, isPlanned).count).toBe(1);
  });
});

describe("draftsToCheck", () => {
  it("limits the requests and says how many drafts are left out", () => {
    const drafts = Array.from({ length: MAX_DRAFTS_CHECKED + 2 }, (_, n) => job(n, { status: "DRAFT" }));
    const { checked, unchecked } = draftsToCheck([job(99), ...drafts]);
    expect(checked).toEqual(drafts.slice(0, MAX_DRAFTS_CHECKED));
    expect(unchecked).toBe(2);
    expect(draftsToCheck([job(99)])).toEqual({ checked: [], unchecked: 0 });
  });
});

describe("attentionGroups", () => {
  it("is empty when nothing waits, or when nothing could be loaded", () => {
    expect(attentionGroups(nothing)).toEqual([]);
    expect(
      attentionGroups({ jobs: null, drafts: null, candidates: null, interviews: null, proposals: null }),
    ).toEqual([]);
  });

  it("asks for approval only when a draft has requirements", () => {
    const [approve, analyze] = attentionGroups({ ...nothing, drafts: [draft(1), draft(2, [])] });
    expect(approve).toMatchObject({ id: "approve", count: "1" });
    expect(approve?.items).toMatchObject([{ title: "Job 1", href: `/jobs/${uuid(1)}` }]);
    expect(analyze).toMatchObject({ id: "analyze", items: [{ title: "Job 2" }] });
  });

  it("leaves out a draft that was approved since the list was read", () => {
    expect(ids({ drafts: [{ job: job(1), requirements: requirementFixtures }] })).toEqual([]);
    expect(ids({ drafts: [{ job: job(1), requirements: [] }] })).toEqual([]);
  });

  it("includes failed and abandoned analyses, and not running ones", () => {
    const [group] = attentionGroups({
      ...nothing,
      jobs: page([
        job(1, { status: "FAILED" }),
        job(2, { status: "ANALYZING", updatedAt: "2020-01-01T00:00:00.000Z" }),
        job(3, { status: "ANALYZING", updatedAt: new Date().toISOString() }),
      ]),
    });
    expect(group?.items.map(({ title }) => title)).toEqual(["Job 1", "Job 2"]);
  });

  it("separates interviews that have not started from those without a report", () => {
    const groups = attentionGroups({
      ...nothing,
      interviews: page([
        interview(1),
        interview(2, { status: "IN_PROGRESS" }),
        interview(3, { status: "COMPLETED" }),
      ]),
    });
    expect(groups).toMatchObject([
      { id: "upcoming", count: "1", items: [{ title: "1 interview has not started", href: "/interviews" }] },
      { id: "in-progress", count: "1", items: [{ href: `/interviews/${uuid(2)}` }] },
    ]);
  });

  it("lists resumes that were not read or could not be", () => {
    const [group] = attentionGroups({
      ...nothing,
      candidates: page([
        { ...candidateFixture, id: uuid(1), status: "FAILED" },
        { ...candidateFixture, id: uuid(2), status: "PROCESSING" },
        candidateFixture,
      ]),
    });
    expect(group).toMatchObject({ id: "resumes", count: "2" });
  });

  it("shows three items and links to the rest", () => {
    const drafts = [1, 2, 3, 4, 5].map((n) => draft(n));
    const [group] = attentionGroups({ ...nothing, drafts });
    expect(group).toMatchObject({ count: "5", more: { text: "2 more in Jobs", href: "/jobs" } });
    expect(group?.items).toHaveLength(3);
  });
});

describe("attentionGroups with an incomplete list", () => {
  it("marks each count as a lower limit", () => {
    const groups = attentionGroups({
      jobs: page([job(1, { status: "FAILED" })], uuid(1)),
      drafts: [1, 2, 3, 4].map((n) => draft(n)),
      candidates: page([{ ...candidateFixture, status: "FAILED" }], uuid(2)),
      interviews: page([interview(1), interview(2, { status: "IN_PROGRESS" })], uuid(2)),
      proposals: page([interviewProposalFixture], uuid(3)),
    });
    expect(groups.map(({ id, count }) => `${id} ${count}`)).toEqual([
      "approve 4+",
      "proposals 1+",
      "upcoming 1+",
      "in-progress 1+",
      "analyze 1+",
      "resumes 1+",
    ]);
    expect(groups[0]?.more?.text).toBe("1+ more in Jobs");
    expect(groups[2]?.items[0]?.title).toBe("At least 1 interview has not started");
  });

  it("does so too when older drafts were not checked", () => {
    const jobs = Array.from({ length: MAX_DRAFTS_CHECKED + 1 }, (_, n) => job(n, { status: "DRAFT" }));
    expect(attentionGroups({ ...nothing, jobs: page(jobs), drafts: [draft(1)] })).toMatchObject([
      { id: "approve", count: "1+" },
    ]);
  });
});

describe("proposalItems", () => {
  const proposals = [interviewProposalFixture, ...resumeProposalFixtures];

  it("makes one item per candidate and says what came from interview notes", () => {
    expect(proposalItems(proposals, [candidateFixture], [])).toMatchObject([
      {
        title: "Review evidence for Asha Example",
        detail: "5 suggested changes, 1 from interview notes",
        href: `/candidates/${candidateFixture.id}`,
      },
    ]);
  });

  it("opens the right job when an interview shows which one it is", () => {
    const [item] = proposalItems(proposals, [], [interview(1)]);
    expect(item?.href).toBe(`/candidates/${candidateFixture.id}?job=${jobFixture.id}`);
    expect(item?.title).toBe("Review evidence for Asha Example");
  });

  it("does not invent a name for a candidate that was not loaded", () => {
    expect(proposalItems(proposals, [], [])[0]?.title).toBe("Review evidence for a candidate");
  });
});

describe("eventJobTitle", () => {
  it("names the job, never the candidate", () => {
    const jobs = [job(1)];
    const interviews = [interview(2)];
    expect(eventJobTitle({ entityType: "JOB", entityId: uuid(1) }, jobs, interviews)).toBe("Job 1");
    expect(eventJobTitle({ entityType: "INTERVIEW_SESSION", entityId: uuid(2) }, jobs, interviews)).toBe(
      "Senior Backend Engineer",
    );
    expect(eventJobTitle({ entityType: "CANDIDATE", entityId: uuid(1) }, jobs, interviews)).toBeNull();
    expect(eventJobTitle({ entityType: "JOB", entityId: uuid(9) }, jobs, interviews)).toBeNull();
  });
});
