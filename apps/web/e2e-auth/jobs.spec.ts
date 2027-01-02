import type { Job } from "@hireflow/shared";
import { jobFixture } from "@hireflow/shared/fixtures";
import { expect, test, type Page } from "@playwright/test";
import { recruiter, signIn } from "./sign-in";

// The list endpoint is answered here, so these tests cover the screen, not the API.
const JOBS = /\/api\/v1\/jobs(\?|$)/;
const jobId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const job = (n: number, changes: Partial<Job> = {}): Job => ({
  ...jobFixture,
  id: jobId(n),
  title: `Job ${n}`,
  createdAt: "2026-12-15T09:30:00.000Z",
  ...changes,
});
const list = (items: Job[], nextCursor: string | null = null) => ({ json: { items, nextCursor } });

async function openJobs(page: Page) {
  await page.goto("/sign-in?next=/jobs");
  await signIn(page, recruiter);
  await expect(page.getByRole("heading", { level: 1, name: "Jobs" })).toBeVisible();
}
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("shows a loading note, then each job's details and status", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(JOBS, async (route) => {
    await held;
    await route.fulfill(
      list([
        job(1, { department: "Platform", location: "Bengaluru", status: "READY" }),
        job(2, { department: null, location: "Remote", status: "DRAFT" }),
        job(3, { department: null, location: null, status: "ANALYZING" }),
        job(4, { status: "FAILED" }),
        job(5, { status: "ARCHIVED" }),
      ]),
    );
  });
  await openJobs(page);
  await expect(page.getByText("Loading jobs…")).toBeVisible();
  release();

  const rows = page.getByRole("region", { name: "All jobs" }).getByRole("listitem");
  await expect(rows).toHaveText([
    /^Job 1Platform, BengaluruReadyCreated 15 Dec 2026$/,
    /^Job 2RemoteDraftCreated/,
    /^Job 3AnalyzingCreated/,
    /^Job 4.*Analysis failedCreated/,
    /^Job 5.*ArchivedCreated/,
  ]);
  await expect(page.getByText("Loading jobs…")).toBeHidden();
  await expect(page.getByRole("button", { name: "Show older" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Create Job" })).toHaveAttribute("href", "/jobs/new");
});

test("explains a failed request and recovers on retry", async ({ page }) => {
  await page.route(JOBS, (route) => route.abort());
  await openJobs(page);
  await expect(page.getByText("Could not reach the HireFlow API")).toBeVisible();
  await expect(page.getByText("No jobs yet")).toBeHidden();
  await page.unroute(JOBS);
  await page.route(JOBS, (route) => route.fulfill(list([job(1)])));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Job 1" })).toBeVisible();
});

test("invites the first job when there are none", async ({ page }) => {
  await page.route(JOBS, (route) => route.fulfill(list([])));
  await openJobs(page);
  const empty = page.getByRole("main").locator("section");
  await expect(empty.getByRole("heading", { name: "No jobs yet" })).toBeVisible();
  await expect(empty.getByRole("link", { name: "Create Job" })).toBeVisible();
});

test("adds older jobs by cursor and keeps the list when a page fails", async ({ page }) => {
  const cursors: (string | null)[] = [];
  let fail = true;
  await page.route(JOBS, (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    cursors.push(cursor);
    if (cursor === null) return route.fulfill(list([job(1), job(2)], jobId(2)));
    if (cursor === jobId(2) && fail) return route.abort();
    if (cursor === jobId(2)) return route.fulfill(list([job(3)], jobId(3)));
    return route.fulfill(list([job(4)]));
  });
  await openJobs(page);
  const titles = page.getByRole("region", { name: "All jobs" }).getByRole("heading", { level: 3 });
  const older = page.getByRole("button", { name: "Show older" });
  await expect(titles).toHaveText(["Job 1", "Job 2"]);
  // Development builds run effects twice, so only later requests are counted.
  cursors.length = 0;

  await older.click();
  await expect(page.getByText("Could not reach the HireFlow API")).toBeVisible();
  await expect(titles).toHaveText(["Job 1", "Job 2"]);

  fail = false;
  await older.click();
  await expect(titles).toHaveText(["Job 1", "Job 2", "Job 3"]);
  await expect(page.getByText("Could not reach the HireFlow API")).toBeHidden();
  await older.click();
  await expect(titles).toHaveText(["Job 1", "Job 2", "Job 3", "Job 4"]);
  await expect(older).toBeHidden();
  expect(cursors).toEqual([jobId(2), jobId(2), jobId(3)]);
});

test("fits a phone screen, even with long names", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route(JOBS, (route) =>
    route.fulfill(
      list([job(1, { title: "W".repeat(200), department: "D".repeat(120), status: "FAILED" })], jobId(1)),
    ),
  );
  await openJobs(page);
  await expect(page.getByText("Analysis failed")).toBeVisible();
  expect(await overflow(page)).toBe(0);
});
