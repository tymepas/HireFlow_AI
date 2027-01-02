import type { ApiErrorCode, Job, JobDetail } from "@hireflow/shared";
import { jobDetailFixture, jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { expect, test, type Page } from "@playwright/test";
import { recruiter, signIn } from "./sign-in";

// The job endpoints are answered here, so these tests cover the screen, not the API.
const LIST = /\/api\/v1\/jobs(\?|$)/;
const DETAIL = /\/api\/v1\/jobs\/[^/?]+$/;
const path = `/jobs/${jobFixture.id}`;

const detail = (changes: Partial<Job> = {}, requirements = requirementFixtures) => ({
  json: { job: { ...jobFixture, ...changes }, requirements } satisfies JobDetail,
});
const failure = (
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: { path: string; message: string }[],
) => ({ status, json: { error: { code, message, requestId: "test-request", details } } });

async function openJob(page: Page, address = path) {
  await page.goto(`/sign-in?next=${encodeURIComponent(address)}`);
  await signIn(page, recruiter);
  await expect(page).toHaveURL(address);
}
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const description = (page: Page) => page.getByRole("region", { name: "Job description" });
const requirements = (page: Page) => page.getByRole("region", { name: "Requirements found" });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("opens from a row in the Jobs list, by mouse or keyboard, and goes back", async ({ page }) => {
  const requested: string[] = [];
  await page.route(LIST, (route) =>
    route.fulfill({ json: { items: [jobFixture], nextCursor: null } }),
  );
  await page.route(DETAIL, (route) => {
    requested.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fulfill(detail());
  });
  await page.goto("/sign-in?next=/jobs");
  await signIn(page, recruiter);

  const link = page.getByRole("link", { name: jobFixture.title });
  await expect(link).toHaveAttribute("href", path);
  // The whole row opens the job, not only its title.
  const created = await page.getByText("Created").boundingBox();
  if (!created) throw new Error("The row is not visible");
  await page.mouse.click(created.x + created.width / 2, created.y + created.height / 2);
  await expect(page).toHaveURL(path);
  await expect(title(page)).toHaveText(jobFixture.title);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator('[aria-current="page"]')).toHaveText("Jobs");
  // Only this job is read, and nothing is changed.
  expect(new Set(requested)).toEqual(new Set([`GET /api/v1/jobs/${jobFixture.id}`]));

  await page.getByRole("link", { name: "All jobs" }).click();
  await expect(page).toHaveURL("/jobs");
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(path);
  await expect(title(page)).toHaveText(jobFixture.title);
});

test("shows a loading note, then the job's details and full description", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(DETAIL, async (route) => {
    await held;
    await route.fulfill(
      detail({ department: "Platform", location: "Bengaluru", createdAt: "2026-12-15T09:30:00.000Z" }),
    );
  });
  await openJob(page);
  await expect(page.getByText("Loading job…")).toBeVisible();
  release();

  await expect(title(page)).toHaveText(jobFixture.title);
  await expect(page.getByText("Loading job…")).toBeHidden();
  const main = page.getByRole("main");
  await expect(main.getByText("Platform, Bengaluru")).toBeVisible();
  await expect(main.getByText("Ready", { exact: true })).toBeVisible();
  await expect(main.getByText("Created 15 Dec 2026")).toBeVisible();
  // innerText keeps the line breaks that the reader sees.
  const shown = await description(page).getByRole("paragraph").innerText();
  expect(shown).toBe(jobFixture.description);
  await expect(main.getByText("Awaiting approval.")).toBeHidden();
  await expect(main.getByText("Approved.")).toBeVisible();
  // Read-only: nothing to edit, approve or analyze.
  await expect(main.getByRole("button")).toHaveCount(0);
  await expect(main.getByRole("textbox")).toHaveCount(0);
});

test("leaves out a department and location that are not set", async ({ page }) => {
  await page.route(DETAIL, (route) => route.fulfill(detail({ department: null, location: null })));
  await openJob(page);
  await expect(title(page)).toHaveText(jobFixture.title);
  await expect(page.getByRole("main").locator("header")).toHaveText(jobFixture.title);
});

test("lists requirements in order, each with its source excerpt", async ({ page }) => {
  await page.route(DETAIL, (route) =>
    route.fulfill(detail({}, [...requirementFixtures].reverse())),
  );
  await openJob(page);
  const items = requirements(page).getByRole("listitem");
  await expect(items.getByRole("heading", { level: 3 })).toHaveText(
    requirementFixtures.map(({ label }) => label),
  );
  await expect(items.getByRole("blockquote")).toHaveText(
    requirementFixtures.map(({ sourceExcerpt }) => sourceExcerpt),
  );
  await expect(items.first()).toContainText("Must have · Skill");
  await expect(items.first()).toContainText("Has built production APIs in TypeScript.");
  await expect(items.nth(3)).toContainText("Nice to have · Experience");
});

test("shows an analyzed draft as awaiting approval, not as ready", async ({ page }) => {
  await page.route(DETAIL, (route) => route.fulfill(detail({ status: "DRAFT" })));
  await openJob(page);
  const main = page.getByRole("main");
  await expect(main.getByText("Draft", { exact: true })).toBeVisible();
  await expect(main.getByText("Ready", { exact: true })).toBeHidden();
  await expect(requirements(page)).toContainText(
    "Awaiting approval. This job stays a draft until a recruiter approves these requirements.",
  );
  await expect(requirements(page).getByRole("listitem")).toHaveCount(requirementFixtures.length);
  await expect(main.getByText("Approved.")).toBeHidden();
  // Nothing is approved until the recruiter asks for it. Another analysis may replace them.
  await expect(main.getByRole("button", { name: "Approve 5 requirements" })).toBeVisible();
  await expect(main.getByRole("button", { name: "Analyze JD again" })).toBeVisible();
});

for (const [status, note] of [
  ["DRAFT", "No requirements have been found in this description yet."],
  ["FAILED", "The analysis failed, so no requirements were saved."],
] as const) {
  test(`explains why a ${status} job has no requirements`, async ({ page }) => {
    await page.route(DETAIL, (route) => route.fulfill(detail({ status }, [])));
    await openJob(page);
    await expect(requirements(page).getByText("No requirements to show")).toBeVisible();
    await expect(requirements(page).getByText(note)).toBeVisible();
    await expect(requirements(page).getByRole("listitem")).toHaveCount(0);
    await expect(description(page)).toContainText("Hands-on PostgreSQL schema design.");
  });
}

test("says when a job does not exist, without offering a retry", async ({ page }) => {
  await page.route(DETAIL, (route) => route.fulfill(failure(404, "NOT_FOUND", "Job not found")));
  await page.route(LIST, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  await openJob(page);
  await expect(title(page)).toHaveText("Job not found");
  await expect(page.getByRole("button", { name: "Try again" })).toBeHidden();
  await page.getByRole("link", { name: "All jobs" }).click();
  await expect(page).toHaveURL("/jobs");
});

test("treats a malformed job ID as a missing job", async ({ page }) => {
  await page.route(DETAIL, (route) =>
    route.fulfill(
      failure(400, "VALIDATION_ERROR", "Invalid request", [
        { path: "params.jobId", message: "Invalid UUID" },
      ]),
    ),
  );
  await openJob(page, "/jobs/not-a-job");
  await expect(title(page)).toHaveText("Job not found");
});

test("explains a failed request and recovers on retry", async ({ page }) => {
  let fail = true;
  await page.route(DETAIL, (route) =>
    route.fulfill(fail ? failure(500, "INTERNAL_ERROR", "Something went wrong on our side") : detail()),
  );
  await openJob(page);
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText("Something went wrong on our side");
  await expect(page.getByText("Job not found")).toBeHidden();
  await expect(page.getByRole("link", { name: "All jobs" })).toBeVisible();

  fail = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(title(page)).toHaveText(jobFixture.title);
  await expect(alert).toBeHidden();
});

test("puts the panels side by side on a wide screen and stacks them on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(DETAIL, (route) => route.fulfill(detail()));
  await openJob(page);
  await expect(title(page)).toHaveText(jobFixture.title);
  const boxes = async () => {
    const [left, right] = [await description(page).boundingBox(), await requirements(page).boundingBox()];
    if (!left || !right) throw new Error("A panel is not visible");
    return { left, right };
  };
  const wide = await boxes();
  expect(wide.right.x).toBeGreaterThanOrEqual(wide.left.x + wide.left.width);
  expect(wide.right.y).toBe(wide.left.y);
  expect(await overflow(page)).toBe(0);

  await page.setViewportSize({ width: 360, height: 740 });
  const narrow = await boxes();
  expect(narrow.right.x).toBe(narrow.left.x);
  expect(narrow.right.y).toBeGreaterThanOrEqual(narrow.left.y + narrow.left.height);
  expect(await overflow(page)).toBe(0);
});

test("fits a phone screen, even with long unbroken text", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const [requirement] = jobDetailFixture.requirements;
  if (!requirement) throw new Error("The fixture has no requirements");
  await page.route(DETAIL, (route) =>
    route.fulfill(
      detail(
        {
          title: "W".repeat(200),
          department: "D".repeat(120),
          location: "L".repeat(120),
          description: "J".repeat(2_000),
          status: "FAILED",
        },
        [
          {
            ...requirement,
            label: "R".repeat(200),
            description: "T".repeat(500),
            sourceExcerpt: "S".repeat(500),
          },
        ],
      ),
    ),
  );
  await openJob(page);
  await expect(page.getByText("Analysis failed")).toBeVisible();
  expect(await overflow(page)).toBe(0);
  // Nothing is cut off inside a panel either.
  for (const panel of [description(page), requirements(page)]) {
    expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  }
});
