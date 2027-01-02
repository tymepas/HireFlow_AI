import type { ApiErrorCode, ApproveRequirementsBody, Job, JobDetail } from "@hireflow/shared";
import { jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { expect, test, type Page, type Route } from "@playwright/test";
import { recruiter, signIn } from "./sign-in";

// The job endpoints are answered here. approve-job-api.spec.ts uses the real API.
const DETAIL = /\/api\/v1\/jobs\/[^/?]+$/;
const APPROVE = /\/api\/v1\/jobs\/[^/?]+\/requirements\/approve$/;
const path = `/jobs/${jobFixture.id}`;

type Answer = (route: Route) => Promise<void>;
const job =
  (changes: Partial<Job>, requirements: JobDetail["requirements"] = requirementFixtures): Answer =>
  (route) =>
    route.fulfill({ json: { job: { ...jobFixture, ...changes }, requirements } satisfies JobDetail });
const refuse =
  (status: number, code: ApiErrorCode, details?: { path: string; message: string }[]): Answer =>
  (route) =>
    route.fulfill({
      status,
      json: { error: { code, message: "Server wording", requestId: "test-request", details } },
    });
const offline: Answer = (route) => route.abort("connectionfailed");
const draft = job({ status: "DRAFT" });
const approved = job({ status: "READY" });

/** Opens the job. `server.job` answers each read, and `server.approve` each approval. */
async function openJob(page: Page, first: Answer = draft, approve: Answer = approved) {
  const server = { job: first, approve, sent: [] as ApproveRequirementsBody[] };
  await page.route(DETAIL, (route) => server.job(route));
  await page.route(APPROVE, (route) => {
    server.sent.push(route.request().postDataJSON());
    return server.approve(route);
  });
  await page.goto(`/sign-in?next=${encodeURIComponent(path)}`);
  await signIn(page, recruiter);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(jobFixture.title);
  return server;
}
const main = (page: Page) => page.getByRole("main");
const requirements = (page: Page) => page.getByRole("region", { name: "Requirements found" });
const items = (page: Page) => requirements(page).getByRole("listitem");
const button = (page: Page, name: string | RegExp) => main(page).getByRole("button", { name });
const approveButton = (page: Page) => button(page, /^Approve \d/);
const alert = (page: Page) => main(page).getByRole("alert");
const shown = requirementFixtures.map(({ id, updatedAt }) => ({ id, updatedAt }));
const label = requirementFixtures[0]?.label ?? "";

test("approves only when asked to, and then shows an approved list that cannot change", async ({ page }) => {
  const server = await openJob(page);
  await expect(requirements(page)).toContainText("Awaiting approval.");
  expect(server.sent).toEqual([]);
  await approveButton(page).dblclick();
  await expect(main(page).getByRole("status")).toHaveText(/^Requirements approved\./);
  await expect(main(page).getByText(/^Requirements approved\./)).toBeFocused();
  await expect(main(page).getByText("Ready", { exact: true })).toBeVisible();
  await expect(requirements(page)).toContainText("Approved.");
  await expect(requirements(page)).not.toContainText("Awaiting approval.");
  await expect(items(page)).toHaveCount(5);
  await expect(main(page).getByRole("button")).toHaveCount(0);
  expect(server.sent).toEqual([{ requirements: shown, removed: [] }]);
});

test("sends corrections and removals, and can take both back", async ({ page }) => {
  const server = await openJob(page);
  const first = items(page).first();
  await button(page, `Correct: ${label}`).click();
  await first.getByLabel("Requirement", { exact: true }).fill("TypeScript");
  await first.getByLabel("Importance").selectOption("PREFERRED");
  await expect(first.getByLabel("Passage from the job description")).toHaveValue(
    requirementFixtures[0]?.sourceExcerpt ?? "",
  );
  await button(page, `Done: ${label}`).click();
  await expect(first).toContainText("Corrected by you. Not saved until you approve.");
  await expect(first).toContainText("Nice to have · Skill");

  await items(page).nth(1).getByRole("button", { name: /^Remove/ }).click();
  await items(page).nth(2).getByRole("button", { name: /^Remove/ }).click();
  await expect(items(page).nth(2)).toContainText("Will be removed when you approve.");
  await items(page).nth(2).getByRole("button", { name: /^Keep/ }).click();
  await expect(requirements(page)).toContainText("4 to approve, 1 corrected, 1 to remove.");
  expect(server.sent).toEqual([]);

  await button(page, "Approve 4 requirements").click();
  await expect(requirements(page)).toContainText("Approved.");
  expect(server.sent).toEqual([
    {
      requirements: [{ ...shown[0], label: "TypeScript", importance: "PREFERRED" }, ...shown.slice(2)],
      removed: [shown[1]],
    },
  ]);
});

test("undoes a correction, and never approves an empty list or an empty requirement", async ({ page }) => {
  const server = await openJob(page, job({ status: "DRAFT" }, requirementFixtures.slice(0, 1)));
  await button(page, /^Correct/).click();
  await items(page).getByLabel("Requirement", { exact: true }).fill(" ");
  await approveButton(page).click();
  await expect(items(page)).toContainText("Enter the requirement, or remove it.");
  await button(page, /^Undo changes/).click();
  await expect(items(page).getByLabel("Requirement", { exact: true })).toHaveValue(label);
  await button(page, /^Remove/).click();
  await expect(requirements(page)).toContainText("Keep at least one requirement");
  await expect(approveButton(page)).toHaveAttribute("aria-disabled", "true");
  await approveButton(page).click({ force: true });
  expect(server.sent).toEqual([]);
});

test("shows a refused correction next to its requirement, and keeps what was typed", async ({ page }) => {
  const message = "Use the passage's own words";
  const server = await openJob(
    page,
    draft,
    refuse(400, "VALIDATION_ERROR", [{ path: "body.requirements.0.label", message }]),
  );
  await button(page, `Correct: ${label}`).click();
  const field = items(page).first().getByLabel("Requirement", { exact: true });
  await field.fill("Haskell");
  await approveButton(page).click();
  await expect(alert(page)).toContainText("Not approved. One requirement cannot be approved");
  await expect(requirements(page)).toContainText("Approval failed.");
  await expect(items(page).first()).toContainText(message);
  await expect(field).toHaveValue("Haskell");
  await expect(field).toHaveAttribute("aria-invalid", "true");

  server.approve = approved;
  await field.fill("TypeScript");
  await approveButton(page).click();
  await expect(alert(page)).toBeHidden();
  await expect(requirements(page)).toContainText("Approved.");
  expect(server.sent[1]?.requirements[0]?.label).toBe("TypeScript");
});

test("shows the current list after a stale approval, and starts a new review", async ({ page }) => {
  const server = await openJob(page, draft, refuse(409, "CONFLICT"));
  await items(page).nth(0).getByRole("button", { name: /^Remove/ }).click();
  const changed = requirementFixtures.slice(2).map((item) => ({ ...item, updatedAt: "2027-01-03T08:00:00.000Z" }));
  server.job = job({ status: "DRAFT" }, changed);
  await approveButton(page).click();
  await expect(alert(page)).toContainText("The requirements changed since this page showed them");
  await expect(requirements(page)).toContainText("Not approved: the list changed.");
  await expect(items(page)).toHaveCount(3);
  await expect(requirements(page)).not.toContainText("Will be removed");

  server.approve = approved;
  await button(page, "Approve 3 requirements").click();
  await expect(requirements(page)).toContainText("Approved.");
  expect(server.sent[1]).toEqual({ requirements: changed.map(({ id, updatedAt }) => ({ id, updatedAt })), removed: [] });
});

test("says when someone else approved first", async ({ page }) => {
  const server = await openJob(page, draft, refuse(409, "CONFLICT"));
  server.job = approved;
  await approveButton(page).click();
  await expect(alert(page)).toContainText("already approved, and your changes were not saved");
  await expect(requirements(page)).toContainText("Approved.");
  await expect(approveButton(page)).toBeHidden();
});

test("keeps the changes when evidence depends on a requirement", async ({ page }) => {
  await openJob(page, draft, refuse(409, "CONFLICT"));
  await items(page).nth(0).getByRole("button", { name: /^Remove/ }).click();
  await approveButton(page).click();
  await expect(alert(page)).toContainText("already depend on a requirement you removed or corrected");
  await expect(items(page).first()).toContainText("Will be removed when you approve.");
  await expect(button(page, "Approve 4 requirements")).toBeVisible();
});

test("reads the job again after a lost answer, and never assumes success", async ({ page }) => {
  const server = await openJob(page, draft, refuse(500, "INTERNAL_ERROR"));
  await approveButton(page).click();
  await expect(alert(page)).toContainText("nothing was saved");
  await expect(main(page).getByText("Draft", { exact: true })).toBeVisible();

  server.approve = offline;
  server.job = offline;
  await approveButton(page).click();
  await expect(alert(page)).toContainText("could not confirm whether the approval was saved");
  await expect(requirements(page)).toContainText("Approval not confirmed.");
  await expect(approveButton(page)).toHaveAttribute("aria-disabled", "true");
  server.job = approved;
  await button(page, "Check job status").click();
  await expect(requirements(page)).toContainText("Approved.");
  expect(server.sent).toHaveLength(2);
});

test("says when the job is gone", async ({ page }) => {
  await openJob(page, draft, refuse(404, "NOT_FOUND"));
  await approveButton(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Job not found");
  await expect(alert(page)).toHaveText("This job no longer exists, so nothing was approved.");
});

test("fits a phone screen while correcting, with buttons that are easy to tap", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openJob(page);
  await button(page, `Correct: ${label}`).click();
  for (const name of [/^Done/, `Remove: ${label}`, /^Approve \d/]) {
    expect((await button(page, name).first().boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
