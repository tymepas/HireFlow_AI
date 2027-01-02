import type { AuditEvent, Candidate, InterviewListItem, Job, JobDetail } from "@hireflow/shared";
import {
  candidateFixture,
  fixtureIds,
  interviewProposalFixture,
  interviewSessionFixture,
  jobFixture,
  requirementFixtures,
  resumeProposalFixtures,
} from "@hireflow/shared/fixtures";
import { expect, test, type Page, type Route } from "@playwright/test";
import { recruiter, signIn } from "./sign-in";

// All lists are answered here, except in the last test, which uses the real API.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const list = <T>(items: T[], nextCursor: string | null = null) => ({ items, nextCursor });
const job = (n: number, changes: Partial<Job> = {}): Job => ({
  ...jobFixture,
  id: uuid(n),
  title: `Job ${n}`,
  ...changes,
});
const candidate = (n: number, changes: Partial<Candidate> = {}): Candidate => ({
  ...candidateFixture,
  id: uuid(n),
  displayName: `Candidate ${n}`,
  ...changes,
});
const interview = (n: number, changes: Partial<InterviewListItem> = {}): InterviewListItem => ({
  ...interviewSessionFixture,
  id: uuid(n),
  title: `Interview ${n}`,
  status: "PLANNED",
  candidateName: "Asha Example",
  jobTitle: "Senior Backend Engineer",
  ...changes,
});
const event = (n: number, changes: Partial<AuditEvent> = {}): AuditEvent => ({
  id: uuid(n),
  workspaceId: fixtureIds.workspace,
  actorType: "RECRUITER",
  actorId: uuid(999),
  actorName: null,
  action: "JOB_CREATED",
  entityType: "JOB",
  entityId: uuid(1),
  summary: "RECORDED SUMMARY",
  requestId: null,
  createdAt: "2026-12-15T09:30:00.000Z",
  ...changes,
});

interface Answers {
  jobs?: unknown;
  candidates?: unknown;
  interviews?: unknown;
  "evidence-proposals"?: unknown;
  "audit-events"?: unknown;
  details?: JobDetail[];
}

/** Answers every list. What is left out is empty, and "fail" ends the request. */
async function answer(page: Page, { details = [], ...lists }: Answers) {
  await page.unrouteAll();
  for (const name of ["jobs", "candidates", "interviews", "evidence-proposals", "audit-events"] as const) {
    const body = lists[name] ?? list([]);
    await page.route(new RegExp(`/api/v1/${name}(\\?|$)`), (route: Route) =>
      body === "fail" ? route.abort() : route.fulfill({ json: body }),
    );
  }
  await page.route(/\/api\/v1\/jobs\/[^/?]+$/, (route) => {
    const detail = details.find((item) => route.request().url().endsWith(item.job.id));
    return detail ? route.fulfill({ json: detail }) : route.abort();
  });
}
async function openDashboard(page: Page) {
  await page.goto("/sign-in?next=/dashboard");
  await signIn(page, recruiter);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
}
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const metric = (page: Page, name: string) =>
  region(page, "Overview").getByRole("listitem").filter({ has: page.getByRole("link", { name }) });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const awaiting = job(2, { status: "DRAFT" });
const unread = job(3, { status: "DRAFT" });
const busy: Answers = {
  jobs: list([job(1), awaiting, unread, job(4, { status: "FAILED" }), job(5, { status: "ARCHIVED" })]),
  details: [
    { job: awaiting, requirements: requirementFixtures },
    { job: unread, requirements: [] },
  ],
  candidates: list([candidateFixture, candidate(11, { status: "FAILED" })]),
  interviews: list([
    interview(21),
    interview(22, { status: "IN_PROGRESS" }),
    interview(23, { status: "COMPLETED" }),
  ]),
  "evidence-proposals": list([interviewProposalFixture, ...resumeProposalFixtures]),
  "audit-events": list([
    event(31),
    event(32, {
      actorType: "AGENT",
      actorId: null,
      actorName: "interview-intelligence",
      action: "QUESTIONS_GENERATED",
      entityType: "INTERVIEW_SESSION",
      entityId: uuid(21),
    }),
    event(33, { action: "CANDIDATE_DELETED", entityType: "CANDIDATE", entityId: uuid(50) }),
  ]),
};

test("shows skeletons while loading, then the numbers", async ({ page }) => {
  await answer(page, busy);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/api\/v1\/(jobs|candidates|interviews|evidence-proposals|audit-events)(\?|$)/, async (route) => {
    await held;
    await route.fallback();
  });
  await openDashboard(page);
  await expect(region(page, "Needs your attention").getByRole("status")).toHaveText(
    "Loading what needs your attention…",
  );
  await expect(region(page, "Recent activity").getByRole("status")).toBeVisible();
  await expect(metric(page, "Ready jobs").getByRole("status")).toHaveText("Loading ready jobs…");
  await expect(page.getByText("Nothing is waiting for you.")).toBeHidden();
  release();

  await expect(metric(page, "Ready jobs")).toHaveText("Ready jobs1Requirements approved");
  await expect(metric(page, "Candidates")).toHaveText("Candidates2Across all jobs");
  await expect(metric(page, "Upcoming interviews")).toHaveText("Upcoming interviews1Created, not started");
  await expect(metric(page, "Evidence to review")).toHaveText("Evidence to review5Suggested changes");
  await expect(region(page, "Needs your attention").getByRole("status")).toBeHidden();
  await expect(page.getByRole("main").getByRole("alert")).toBeHidden();
});

test("asks only for the lists it needs, and only for open suggestions", async ({ page }) => {
  await answer(page, busy);
  const asked = new Set<string>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/v1/") && request.method() === "GET") {
      asked.add(url.pathname.slice("/api/v1".length) + url.search);
    }
  });
  await openDashboard(page);
  await expect(region(page, "Needs your attention").getByText("Requirements awaiting approval")).toBeVisible();
  expect([...asked].sort()).toEqual(
    [
      "/audit-events?limit=8",
      "/candidates?limit=100",
      "/evidence-proposals?reviewStatus=proposed&limit=100",
      "/health",
      "/interviews?limit=100",
      "/jobs?limit=100",
      `/jobs/${awaiting.id}`,
      `/jobs/${unread.id}`,
      "/me",
    ].sort(),
  );
});

test("lists what waits for the recruiter, with a link to each page", async ({ page }) => {
  await answer(page, busy);
  await openDashboard(page);
  const attention = region(page, "Needs your attention");

  const approval = attention.getByRole("region", { name: "Requirements awaiting approval 1" });
  await expect(approval.getByRole("listitem")).toHaveText([/^Job 25 requirements found/]);
  await expect(approval.getByRole("link", { name: "Review requirements for Job 2" })).toHaveAttribute(
    "href",
    `/jobs/${awaiting.id}`,
  );
  const evidence = attention.getByRole("region", { name: "Suggested evidence changes 5" });
  await expect(evidence.getByRole("listitem")).toHaveText([
    /^Review evidence for Asha Example5 suggested changes, 1 from interview notes/,
  ]);
  await expect(evidence.getByRole("link", { name: "Review changes for Asha Example" })).toHaveAttribute(
    "href",
    `/candidates/${fixtureIds.candidate}?job=${fixtureIds.job}`,
  );
  await expect(attention.getByRole("link", { name: "Open interviews" })).toHaveAttribute("href", "/interviews");
  await expect(attention.getByRole("link", { name: "Continue interview with Asha Example" })).toHaveAttribute(
    "href",
    `/interviews/${uuid(22)}`,
  );
  await expect(
    attention.getByRole("region", { name: "Job descriptions to analyze 2" }).getByRole("listitem"),
  ).toHaveText([/^Job 4The last analysis failed/, /^Job 3It has no requirements yet/]);
  await expect(attention.getByRole("link", { name: "Open candidate Candidate 11" })).toHaveAttribute(
    "href",
    `/candidates/${uuid(11)}`,
  );
});

test("the overview links open the matching page or section", async ({ page }) => {
  await answer(page, busy);
  await openDashboard(page);
  const overview = region(page, "Overview");
  await overview.getByRole("link", { name: "Evidence to review" }).click();
  await expect(region(page, "Needs your attention")).toBeFocused();
  for (const [name, path] of [
    ["Ready jobs", "/jobs"],
    ["Candidates", "/candidates"],
    ["Upcoming interviews", "/interviews"],
  ] as const) {
    await overview.getByRole("link", { name }).click();
    await expect(page).toHaveURL(path);
    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard/);
  }
});

test("lists interviews that have not started, without inventing a date", async ({ page }) => {
  await answer(page, busy);
  await openDashboard(page);
  const upcoming = region(page, "Upcoming interviews").last();
  await expect(upcoming.getByRole("listitem")).toHaveText([
    "Asha Example: Interview 21Senior Backend EngineerCreated 2 Jan 2027",
  ]);
  await expect(upcoming.getByText("HireFlow does not store interview dates")).toBeVisible();
  await expect(upcoming.getByRole("link", { name: "All interviews" })).toHaveAttribute("href", "/interviews");
  await expect(upcoming.getByRole("link", { name: "Asha Example: Interview 21" })).toHaveAttribute(
    "href",
    `/interviews/${uuid(21)}`,
  );
});

test("shows recent activity in fixed words, without the recorded text", async ({ page }) => {
  await answer(page, busy);
  await openDashboard(page);
  const activity = region(page, "Recent activity");
  await expect(activity.getByRole("listitem")).toHaveText([
    /^JobCreated a jobJob 1 · Another member · 15 Dec 2026, .+Open job$/,
    /^InterviewWrote interview questionsSenior Backend Engineer · Interview intelligence agent · .+Open interview$/,
    /^CandidateDeleted a candidateAnother member · [^O]+$/,
  ]);
  await expect(activity.getByRole("link", { name: "Open job" })).toHaveAttribute("href", `/jobs/${uuid(1)}`);
  await expect(activity.getByRole("link", { name: "Full audit history" })).toHaveAttribute("href", "/reports");
  await expect(page.getByText("RECORDED SUMMARY")).toBeHidden();
  await expect(activity.getByText("Asha Example")).toBeHidden();
});

test("welcomes a new workspace", async ({ page }) => {
  await answer(page, {});
  await openDashboard(page);
  const attention = region(page, "Needs your attention");
  await expect(attention.getByRole("heading", { name: "No jobs yet" })).toBeVisible();
  await expect(attention.getByRole("link", { name: "Create Job" })).toHaveAttribute("href", "/jobs/new");
  await expect(metric(page, "Candidates")).toContainText("0");
  await expect(page.getByText("No upcoming interviews")).toBeVisible();
  await expect(page.getByText("Nothing has been recorded yet.")).toBeVisible();
});

test("says so when nothing is waiting", async ({ page }) => {
  await answer(page, { jobs: list([job(1)]), candidates: list([candidateFixture]) });
  await openDashboard(page);
  await expect(page.getByText("Nothing is waiting for you.")).toBeVisible();
});

test("one failed request hides only its own part, and can be retried", async ({ page }) => {
  await answer(page, { ...busy, "evidence-proposals": "fail", "audit-events": "fail" });
  await openDashboard(page);
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText(
    "Could not load suggested evidence changes, recent activity. Could not reach the HireFlow API",
  );
  await expect(metric(page, "Evidence to review")).toContainText("Not available");
  await expect(metric(page, "Ready jobs")).toContainText("1");
  const attention = region(page, "Needs your attention");
  await expect(attention.getByText("Requirements awaiting approval")).toBeVisible();
  await expect(attention.getByText(/Not checked, .*: suggested evidence changes\./)).toBeVisible();
  await expect(page.getByText("Recent activity could not be loaded.")).toBeVisible();

  await answer(page, busy);
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(alert).toBeHidden();
  await expect(metric(page, "Evidence to review")).toContainText("5");
  await expect(region(page, "Recent activity").getByText("Created a job")).toBeVisible();
});

test("never says that nothing is waiting when something could not be checked", async ({ page }) => {
  // The list loads, but the draft itself does not.
  await answer(page, { jobs: list([awaiting]) });
  await openDashboard(page);
  await expect(page.getByText("Nothing was found in what could be checked.")).toBeVisible();
  await expect(page.getByText(/Not checked, .*: draft jobs\./)).toBeVisible();
  await expect(page.getByText("Nothing is waiting for you.")).toBeHidden();
});

test("labels the numbers of an incomplete list", async ({ page }) => {
  await answer(page, {
    jobs: list([job(1), job(4, { status: "ARCHIVED" })], uuid(4)),
    candidates: list([candidateFixture], candidateFixture.id),
  });
  await openDashboard(page);
  await expect(metric(page, "Ready jobs")).toHaveText("Ready jobs1+In the 100 newest jobs. There are more.");
  await expect(metric(page, "Candidates")).toContainText("1+");
  await expect(page.getByText("Only the 100 newest records of each kind are checked.")).toBeVisible();
  await expect(page.getByText("Nothing is waiting for you.")).toBeHidden();
});

test("fits a phone screen, even with long names", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const long = job(2, { status: "DRAFT", title: "W".repeat(200) });
  await answer(page, {
    ...busy,
    jobs: list([long]),
    details: [{ job: long, requirements: requirementFixtures }],
    interviews: list([interview(21, { title: "T".repeat(200), candidateName: "C".repeat(200) })]),
    "audit-events": list([event(31, { entityId: long.id })]),
  });
  await openDashboard(page);
  await expect(region(page, "Needs your attention").getByText("W".repeat(200)).first()).toBeVisible();
  await expect(region(page, "Recent activity").getByText("Created a job")).toBeVisible();
  expect(await overflow(page)).toBe(0);
});

test("works with the real API, from the dashboard to the ledger", async ({ page }) => {
  await openDashboard(page);
  await expect(metric(page, "Ready jobs")).toContainText(/\d/);
  await expect(page.getByRole("main").getByRole("alert")).toBeHidden();
  const attention = region(page, "Needs your attention");
  await attention.getByRole("link", { name: /^Review changes for / }).first().click();
  await expect(page).toHaveURL(/\/candidates\/.+/);
  await expect(page.getByRole("region", { name: "Evidence ledger" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Suggested change" }).first()).toBeVisible();
});
