import type { ApiErrorCode, DiscardedSource, Job, JobDetail } from "@hireflow/shared";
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
/** The time is now, because an old analysis counts as abandoned. */
const analyzing = () => job({ status: "ANALYZING", updatedAt: new Date().toISOString() });
/** An analysis never approves what it found, so the job is still a DRAFT. */
const analyzed = job({ status: "DRAFT" }, requirementFixtures);
/** The answer to an analysis, which also counts what was discarded. */
const result =
  (
    requirements: JobDetail["requirements"] = [],
    discarded = 0,
    discardedSources: DiscardedSource[] = [],
  ): Answer =>
  (route) =>
    route.fulfill({
      json: { job: { ...jobFixture, status: "DRAFT" }, requirements, discarded, discardedSources },
    });
const success = result(requirementFixtures);
const FOUND = "Analysis finished. 5 requirements found, waiting for a recruiter's approval.";

/** Opens the job. `server.job` answers each read, and `server.analyze` each analysis. */
async function openJob(page: Page, first: Answer, analyze: Answer = success) {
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
  const { answer, release } = hold(success);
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
  // Until the approval, the recruiter can ask for another analysis.
  await expect(button(page, "Analyze JD again")).toBeFocused();
  await expect(button(page, "Approve 5 requirements")).toBeVisible();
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

test("says how many requirements were discarded, also when none were kept", async ({ page }) => {
  const server = await openJob(page, draft, result([], 2));
  await analyzeButton(page).click();
  await expect(note(page)).toContainText("no requirements were kept. 2 were discarded");
  server.analyze = result(requirementFixtures.slice(0, 1), 9);
  await analyzeButton(page).click();
  await expect(note(page)).toContainText("1 requirement kept");
  await expect(note(page)).toContainText("9 others were discarded");
  await expect(note(page)).toContainText("This list may be incomplete");
  await expect(requirements(page).getByRole("listitem")).toHaveCount(1);
});

const notAccepted = (page: Page) => page.getByRole("region", { name: "Not accepted as requirements" });
const description = (page: Page) => page.getByRole("region", { name: "Job description" });
/** A line of the description, as the API returns it. */
const sourceAt = (excerpt: string): DiscardedSource => {
  const start = jobFixture.description.indexOf(excerpt);
  if (start === -1) throw new Error(`Not in the description: ${excerpt}`);
  return { excerpt, start, truncated: false };
};

test("shows discarded passages apart from the requirements, and finds them in the description", async ({ page }) => {
  const [kept, ...others] = requirementFixtures;
  if (!kept) throw new Error("No requirement");
  const sources = others.slice(0, 2).map(({ sourceExcerpt }) => sourceAt(sourceExcerpt));
  const server = await openJob(page, draft, result([kept], 3, sources));
  await expect(notAccepted(page)).toBeHidden();
  await expect(description(page).locator("mark")).toHaveCount(0);
  await analyzeButton(page).click();

  const excerpts = sources.map(({ excerpt }) => excerpt);
  await expect(notAccepted(page)).toContainText("3 suggestions were discarded");
  await expect(notAccepted(page)).toContainText("They are not part of this job’s requirements.");
  await expect(notAccepted(page)).toContainText("There are fewer passages than suggestions");
  await expect(notAccepted(page).getByRole("blockquote")).toHaveText(excerpts);
  await expect(requirements(page).getByRole("listitem")).toHaveCount(1);
  await expect(description(page).locator("mark")).toHaveText(excerpts);
  // Marking the passages does not change the text.
  await expect(description(page).locator("p").last()).toHaveText(jobFixture.description);

  await notAccepted(page).getByRole("link", { name: "Show passage 2 in the description" }).press("Enter");
  const second = description(page).locator("mark").nth(1);
  await expect(second).toBeFocused();
  await expect(second).toBeInViewport();

  // A failed attempt keeps the requirements, so what was discarded with them stays too.
  server.job = job({ status: "DRAFT" }, [kept]);
  server.analyze = refuse(503, "AI_UNAVAILABLE");
  await button(page, "Analyze JD again").click();
  await expect(alert(page)).toBeVisible();
  await expect(notAccepted(page).getByRole("blockquote")).toHaveText(excerpts);

  server.analyze = success;
  await button(page, "Analyze JD again").click();
  await expect(requirements(page).getByRole("listitem")).toHaveCount(5);
  await expect(notAccepted(page)).toBeHidden();
  await expect(description(page).locator("mark")).toHaveCount(0);
});

test("shows discarded passages when nothing was kept, and says when there are none", async ({ page }) => {
  const source = sourceAt(requirementFixtures[0]?.sourceExcerpt ?? "");
  const server = await openJob(page, draft, result([], 1, [source]));
  await analyzeButton(page).click();
  await expect(requirements(page)).toContainText("No requirements to show");
  await expect(notAccepted(page)).toContainText("1 suggestion was discarded");
  await expect(notAccepted(page).getByRole("blockquote")).toHaveText([source.excerpt]);

  server.analyze = result(requirementFixtures.slice(0, 1), 2);
  await analyzeButton(page).click();
  await expect(notAccepted(page)).toContainText("They quoted no text that is in the description");
  await expect(notAccepted(page).getByRole("listitem")).toHaveCount(0);

  server.analyze = result();
  await button(page, "Analyze JD again").click();
  await expect(note(page)).toContainText("No requirements were found");
  await expect(notAccepted(page)).toBeHidden();
});

test("fits discarded passages on a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const source = sourceAt(requirementFixtures[1]?.sourceExcerpt ?? "");
  await openJob(page, draft, result(requirementFixtures.slice(0, 2), 1, [source]));
  await analyzeButton(page).click();
  // The second requirement quotes the same line.
  await expect(notAccepted(page)).toContainText("Something else in this passage was kept as a requirement.");
  const link = notAccepted(page).getByRole("link");
  expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(await overflow(page)).toBe(0);
});

test("analyzes an unapproved draft again, and replaces only what the page shows", async ({ page }) => {
  const server = await openJob(page, analyzed, result(requirementFixtures.slice(0, 2)));
  await expect(requirements(page)).toContainText("Analyzing it again replaces this list");
  await button(page, "Analyze JD again").click();
  await expect(requirements(page).getByRole("listitem")).toHaveCount(2);
  expect(server.sent).toEqual([
    `POST /api/v1/jobs/${jobFixture.id}/analyze ${JSON.stringify({
      replaceUnapproved: true,
      requirementIds: requirementFixtures.map(({ id }) => id),
    })}`,
  ]);
  // The next one names the two that the page shows now.
  await button(page, "Analyze JD again").click();
  await expect.poll(() => server.sent.length).toBe(2);
  const shown = requirementFixtures.slice(0, 2).map(({ id }) => id);
  expect(server.sent[1]).toContain(`"requirementIds":${JSON.stringify(shown)}`);
});

test("keeps the requirements when the API does not allow replacing them", async ({ page }) => {
  const server = await openJob(page, analyzed, refuse(409, "CONFLICT"));
  await button(page, "Analyze JD again").click();
  await expect(alert(page)).toContainText("evidence or interview questions may already depend on");
  await expect(requirements(page).getByRole("listitem")).toHaveCount(5);
  await expect(button(page, "Check job status")).toBeVisible();
  expect(server.sent).toHaveLength(1);
});

test("says when the analysis found nothing, and offers another", async ({ page }) => {
  const server = await openJob(page, draft, result());
  await analyzeButton(page).click();
  await expect(note(page)).toHaveText(
    "Analysis finished. No requirements were found in this description.",
  );
  await expect(status(page, "Draft")).toBeVisible();
  await expect(requirements(page)).toContainText("No requirements have been found");
  await expect(requirements(page)).not.toContainText("Awaiting approval.");
  server.analyze = success;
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

    server.analyze = success;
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
  await expect(button(page, "Analyze JD again")).toBeVisible();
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

  server.analyze = success;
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
  server.job = analyzing();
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
  const server = await openJob(page, analyzing());
  await expect(status(page, "Analyzing")).toBeVisible();
  await expect(analyzeButton(page)).toBeHidden();
  await button(page, "Check job status").click();
  await expect(note(page)).toContainText("The analysis is still running.");
  server.job = analyzed;
  await button(page, "Check job status").click();
  await expect(note(page)).toHaveText(FOUND);
  expect(server.sent).toHaveLength(0);
});

test("offers another analysis when the last one never ended", async ({ page }) => {
  const server = await openJob(page, job({ status: "ANALYZING", updatedAt: "2027-01-01T00:00:00.000Z" }));
  await expect(status(page, "Analysis failed")).toBeVisible();
  await button(page, "Analyze JD again").click();
  await expect(note(page)).toHaveText(FOUND);
  expect(server.sent).toHaveLength(1);
});

test("leaving the page and coming back does not offer a second analysis", async ({ page }) => {
  const { answer, release } = hold(success);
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
