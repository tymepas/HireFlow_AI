import type { ApiErrorCode, Job, JobDetail } from "@hireflow/shared";
import { jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { expect, test, type Page, type Route } from "@playwright/test";
import { recruiter, signIn } from "./sign-in";

// The job endpoints are answered here. Nothing is analyzed, and no job is read or changed.
const LIST = /\/api\/v1\/jobs(\?|$)/;
const DETAIL = /\/api\/v1\/jobs\/[^/?]+$/;
const ANALYZE = /\/api\/v1\/jobs\/[^/?]+\/analyze$/;
const path = `/jobs/${jobFixture.id}`;

type Answer = (route: Route) => Promise<void>;
const job = (changes: Partial<Job> = {}, requirements: JobDetail["requirements"] = []): Answer => {
  const json: JobDetail = { job: { ...jobFixture, ...changes }, requirements };
  return (route) => route.fulfill({ json });
};
const refuse =
  (status: number, code: ApiErrorCode): Answer =>
  (route) =>
    route.fulfill({
      status,
      json: { error: { code, message: "Server wording", requestId: "test-request" } },
    });
const offline: Answer = (route) => route.abort("connectionfailed");
/** Answers only after `release`. */
function hold(answer: Answer) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  return { release, answer: (async (route) => held.then(() => answer(route))) satisfies Answer };
}

const draft = job({ status: "DRAFT" });
/** An analysis never approves what it found, so the job is still a DRAFT. */
const analyzed = job({ status: "DRAFT" }, requirementFixtures);
const FOUND = "Analysis finished. 5 requirements found, waiting for a recruiter's approval.";

/** Opens the job. `server.job` answers each read, and `server.analyze` each analysis. */
async function openJob(page: Page, first: Answer, analyze: Answer = analyzed) {
  const server = { job: first, analyze, reads: 0, sent: [] as string[] };
  await page.route(LIST, (route) =>
    route.fulfill({ json: { items: [jobFixture], nextCursor: null } }),
  );
  await page.route(DETAIL, (route) => {
    server.reads++;
    return server.job(route);
  });
  await page.route(ANALYZE, (route) => {
    const request = route.request();
    server.sent.push(
      `${request.method()} ${new URL(request.url()).pathname} ${request.postData() ?? "no body"}`,
    );
    return server.analyze(route);
  });
  await page.goto(`/sign-in?next=${encodeURIComponent(path)}`);
  await signIn(page, recruiter);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(jobFixture.title);
  return server;
}

const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string) =>
  main(page).getByRole("button", { name, exact: true });
const analyzeButton = (page: Page) => button(page, "Analyze JD");
/** A real click on a button that is marked as disabled, which Playwright would wait for. */
const pressAnyway = (page: Page, name: string) => button(page, name).click({ force: true });
const note = (page: Page) => main(page).getByRole("status");
const alert = (page: Page) => main(page).getByRole("alert");
const requirements = (page: Page) => page.getByRole("region", { name: "Requirements found" });
const status = (page: Page, label: string) => main(page).getByText(label, { exact: true });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("analyzes a draft and shows the requirements from the answer", async ({ page }) => {
  const { answer, release } = hold(analyzed);
  const server = await openJob(page, draft, answer);
  await expect(status(page, "Draft")).toBeVisible();
  await expect(requirements(page)).toContainText("No requirements have been found in this description yet.");
  const reads = server.reads;

  await analyzeButton(page).click();
  await expect(button(page, "Analyzing…")).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "Analyzing…")).toBeFocused();
  await expect(status(page, "Analyzing")).toBeVisible();
  await expect(status(page, "Draft")).toBeHidden();
  await expect(note(page)).toContainText("This can take a few minutes.");
  await expect(requirements(page)).toContainText("This description is being analyzed.");

  release();
  await expect(note(page)).toHaveText(FOUND);
  // The button is gone, so the focus moves to the result.
  await expect(note(page).getByRole("paragraph")).toBeFocused();
  await expect(main(page).getByRole("button")).toHaveCount(0);
  await expect(status(page, "Draft")).toBeVisible();
  await expect(status(page, "Ready")).toBeHidden();
  await expect(requirements(page)).toContainText("Awaiting approval.");
  await expect(requirements(page).getByRole("blockquote")).toHaveText(
    requirementFixtures.map(({ sourceExcerpt }) => sourceExcerpt),
  );
  expect(server.sent).toEqual([`POST /api/v1/jobs/${jobFixture.id}/analyze no body`]);
  // The answer is the whole job, so it is not read again.
  expect(server.reads).toBe(reads);
});

test("says when the analysis found nothing, and offers another", async ({ page }) => {
  const server = await openJob(page, draft, draft);
  await analyzeButton(page).click();
  await expect(note(page)).toHaveText(
    "Analysis finished. No requirements were found in this description.",
  );
  await expect(status(page, "Draft")).toBeVisible();
  await expect(requirements(page)).toContainText("No requirements have been found");
  await expect(requirements(page)).not.toContainText("Awaiting approval.");
  server.analyze = analyzed;
  await analyzeButton(page).click();
  await expect(requirements(page).getByRole("listitem")).toHaveCount(5);
  expect(server.sent).toHaveLength(2);
});

test("a double click and a held Enter key send one request", async ({ page }) => {
  const { answer, release } = hold(refuse(503, "AI_UNAVAILABLE"));
  const server = await openJob(page, draft, answer);
  await analyzeButton(page).dblclick();
  await pressAnyway(page, "Analyzing…");
  for (let press = 0; press < 3; press++) await page.keyboard.press("Enter");
  expect(server.sent).toHaveLength(1);

  // The key is still down when the request fails and the button works again.
  await page.keyboard.down("Enter");
  release();
  await expect(alert(page)).toBeVisible();
  await expect(analyzeButton(page)).toBeFocused();
  for (let repeat = 0; repeat < 3; repeat++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(analyzeButton(page)).toBeVisible();
  expect(server.sent).toHaveLength(1);
});

for (const [code, httpStatus, message] of [
  ["AI_UNAVAILABLE", 503, /The AI service could not be reached/],
  ["AI_INVALID_OUTPUT", 502, /did not return a usable answer/],
] as const) {
  test(`explains ${code}, shows the new status and allows another try`, async ({ page }) => {
    const server = await openJob(page, draft, refuse(httpStatus, code));
    server.job = job({ status: "FAILED" });
    await analyzeButton(page).click();
    await expect(alert(page)).toHaveText(message);
    await expect(status(page, "Analysis failed")).toBeVisible();
    expect(server.sent).toHaveLength(1);

    server.analyze = analyzed;
    await button(page, "Analyze JD again").click();
    await expect(note(page)).toHaveText(FOUND);
    await expect(alert(page)).toBeHidden();
    expect(server.sent).toHaveLength(2);
  });
}

test("explains a CONFLICT and wants a check before another attempt", async ({ page }) => {
  const server = await openJob(page, draft, refuse(409, "CONFLICT"));
  await analyzeButton(page).click();
  await expect(alert(page)).toContainText("This job cannot be analyzed right now.");
  await expect(analyzeButton(page)).toBeHidden();

  server.job = analyzed;
  await button(page, "Check job status").click();
  await expect(requirements(page).getByRole("listitem")).toHaveCount(5);
  await expect(alert(page)).toBeHidden();
  await expect(main(page).getByRole("button")).toHaveCount(0);
  expect(server.sent).toHaveLength(1);
});

test("says when the job is gone", async ({ page }) => {
  const server = await openJob(page, draft, refuse(404, "NOT_FOUND"));
  await analyzeButton(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Job not found");
  await expect(alert(page)).toHaveText("This job no longer exists, so it was not analyzed.");
  await expect(main(page).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "All jobs" })).toBeVisible();
  expect(server.sent).toHaveLength(1);
});

test("explains a server that cannot analyze yet", async ({ page }) => {
  const server = await openJob(page, draft, refuse(501, "NOT_IMPLEMENTED"));
  await analyzeButton(page).click();
  await expect(alert(page)).toHaveText("This server cannot analyze job descriptions yet.");
  await expect(status(page, "Draft")).toBeVisible();
  await expect(analyzeButton(page)).toBeFocused();
  expect(server.sent).toHaveLength(1);
});

test("after a lost connection, reads the job again before offering a retry", async ({ page }) => {
  const server = await openJob(page, draft, offline);
  const { answer, release } = hold(draft);
  server.job = answer;
  const reads = server.reads;
  await analyzeButton(page).click();
  // No other attempt is possible until the job has been read.
  await expect(button(page, "Checking…")).toHaveAttribute("aria-disabled", "true");
  await pressAnyway(page, "Checking…");
  release();
  await expect(alert(page)).toContainText("We did not get an answer to the last analysis request.");
  expect(server.reads).toBe(reads + 1);
  expect(server.sent).toHaveLength(1);

  server.analyze = analyzed;
  await analyzeButton(page).click();
  await expect(requirements(page).getByRole("listitem")).toHaveCount(5);
  expect(server.sent).toHaveLength(2);
});

test("offers only a check while the job cannot be read either", async ({ page }) => {
  const server = await openJob(page, draft, offline);
  server.job = offline;
  await analyzeButton(page).click();
  await expect(alert(page)).toContainText("We could not confirm whether the analysis finished");
  await expect(analyzeButton(page)).toBeHidden();
  await button(page, "Check job status").click();
  await expect(alert(page)).toContainText("The job could not be reloaded");
  await expect(analyzeButton(page)).toBeHidden();

  server.job = draft;
  await button(page, "Check job status").click();
  await expect(note(page)).toHaveText("Job reloaded. It has no requirements yet.");
  await expect(analyzeButton(page)).toBeVisible();
  expect(server.sent).toHaveLength(1);
});

test("shows a result that was saved although the answer was lost", async ({ page }) => {
  const server = await openJob(page, draft, refuse(500, "INTERNAL_ERROR"));
  server.job = analyzed;
  await analyzeButton(page).click();
  await expect(note(page)).toHaveText(FOUND);
  await expect(requirements(page).getByRole("listitem")).toHaveCount(5);
  await expect(alert(page)).toBeHidden();
  expect(server.sent).toHaveLength(1);
});

test("waits far longer than for other requests, then reads the job again", async ({ page }) => {
  await page.clock.install();
  const server = await openJob(page, draft, () => new Promise(() => {}));
  await analyzeButton(page).click();
  await expect.poll(() => server.sent.length).toBe(1);
  server.job = job({ status: "ANALYZING" });
  const reads = server.reads;
  await page.clock.runFor(9 * 60_000);
  await expect(button(page, "Analyzing…")).toBeVisible();
  expect(server.reads).toBe(reads);

  await page.clock.runFor(61_000);
  await expect(note(page)).toContainText("The analysis is still running.");
  await expect(status(page, "Analyzing")).toBeVisible();
  await expect(analyzeButton(page)).toBeHidden();
  await expect(button(page, "Check job status")).toBeVisible();
  expect(server.reads).toBe(reads + 1);
  expect(server.sent).toHaveLength(1);
});

test("checks on an analysis that was started elsewhere", async ({ page }) => {
  const server = await openJob(page, job({ status: "ANALYZING" }));
  await expect(status(page, "Analyzing")).toBeVisible();
  await expect(analyzeButton(page)).toBeHidden();
  await button(page, "Check job status").click();
  await expect(note(page)).toContainText("The analysis is still running.");
  server.job = analyzed;
  await button(page, "Check job status").click();
  await expect(note(page)).toHaveText(FOUND);
  expect(server.sent).toHaveLength(0);
});

test("leaving the page and coming back does not offer a second analysis", async ({ page }) => {
  const { answer, release } = hold(analyzed);
  const server = await openJob(page, draft, answer);
  await analyzeButton(page).click();
  await expect(button(page, "Analyzing…")).toBeVisible();
  await page.getByRole("link", { name: "All jobs" }).click();
  await page.getByRole("link", { name: jobFixture.title }).click();
  // The server still calls it a draft.
  await expect(button(page, "Analyzing…")).toBeVisible();
  await expect(status(page, "Analyzing")).toBeVisible();
  await pressAnyway(page, "Analyzing…");
  release();
  await expect(note(page)).toHaveText(FOUND);
  expect(server.sent).toHaveLength(1);
});

for (const [name, answer] of [
  ["an analyzed draft", analyzed],
  ["an approved job", job({ status: "READY" }, requirementFixtures)],
  ["an archived job", job({ status: "ARCHIVED" })],
] as const) {
  test(`offers no analysis for ${name}`, async ({ page }) => {
    await openJob(page, answer);
    await expect(requirements(page)).toBeVisible();
    await expect(main(page).getByRole("button")).toHaveCount(0);
  });
}

test("fits a phone screen, with a button that is easy to tap", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const server = await openJob(page, job({ status: "DRAFT", title: jobFixture.title }), offline);
  expect((await analyzeButton(page).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  server.job = offline;
  await analyzeButton(page).click();
  await expect(alert(page)).toBeVisible();
  expect(await overflow(page)).toBe(0);
});
