import {
  fixtureIds,
  interviewNoteFixture,
  interviewProposalFixture,
  jobFixture,
  requirementFixtures,
} from "@hireflow/shared/fixtures";
import { expect, test, type Page } from "@playwright/test";
import { recruiter, signIn } from "./sign-in";

// The router ignores Back to an entry that a plain `#` link made: the address changes, but
// the page does not. These follow such a link, leave the page, and go back.
async function open(page: Page, path: string) {
  await page.goto(`/sign-in?next=${encodeURIComponent(path)}`);
  await signIn(page, recruiter);
  await expect(page).toHaveURL(path);
}
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
async function leaveAndGoBack(page: Page) {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Candidates" }).click();
  await expect(heading(page, "Candidates")).toBeVisible();
  await page.goBack();
}

test("Back returns to a page after its skip link was used", async ({ page }) => {
  await open(page, "/jobs");
  await expect(heading(page, "Jobs")).toBeVisible();
  await page.getByRole("link", { name: "Skip to content" }).press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await leaveAndGoBack(page);
  await expect(heading(page, "Jobs")).toBeVisible();
});

test("Back returns to a job after its discarded passage was shown", async ({ page }) => {
  const job = { ...jobFixture, status: "DRAFT" as const };
  const excerpt = requirementFixtures[0]?.sourceExcerpt ?? "";
  const start = jobFixture.description.indexOf(excerpt);
  await page.route(/\/api\/v1\/jobs\/[^/?]+$/, (route) => route.fulfill({ json: { job, requirements: [] } }));
  await page.route(/\/api\/v1\/jobs\/[^/?]+\/analyze$/, (route) =>
    route.fulfill({
      json: { job, requirements: [], discarded: 1, discardedSources: [{ excerpt, start, truncated: false }] },
    }),
  );
  await open(page, `/jobs/${job.id}`);
  await page.getByRole("button", { name: "Analyze JD", exact: true }).click();
  const show = page.getByRole("link", { name: "Show passage 1 in the description" });
  const passage = page.getByRole("region", { name: "Job description" }).locator("mark");
  // The second time, the address is already the same.
  for (let time = 0; time < 2; time++) {
    await show.press("Enter");
    await expect(passage).toBeFocused();
    await expect(passage).toBeInViewport();
  }
  await leaveAndGoBack(page);
  await expect(heading(page, job.title)).toBeVisible();
});

test("Back returns to an interview after its ledger was reviewed", async ({ page }) => {
  // Nothing is saved: the seeded interview has a note, and the suggestion is answered here.
  await page.route("**/interviews/*/evidence-proposals", (route) =>
    route.fulfill({ status: 201, json: { proposals: [interviewProposalFixture], discarded: 0 } }),
  );
  await open(page, `/interviews/${fixtureIds.session}`);
  await expect(page.getByText(interviewNoteFixture.text).first()).toBeVisible();
  await page.getByRole("button", { name: "Find evidence in note" }).first().click();
  const review = page.getByRole("link", { name: "Review in the ledger" });
  await expect(review).toBeVisible();
  // The suggestion makes the ledger load again.
  const ledger = page.getByRole("heading", { name: "Evidence ledger" });
  await expect(ledger).toBeVisible();
  await review.press("Enter");
  await expect(ledger).toBeFocused();
  await expect(ledger).toBeInViewport();
  await leaveAndGoBack(page);
  await expect(heading(page, "Asha Example")).toBeVisible();
});

test("Back returns to the dashboard after its attention section was opened", async ({ page }) => {
  await open(page, "/dashboard");
  await page.getByRole("link", { name: "Evidence to review" }).click();
  await expect(page.getByRole("region", { name: "Needs your attention" })).toBeFocused();
  await leaveAndGoBack(page);
  await expect(heading(page, "Dashboard")).toBeVisible();
});

test("Back returns from the evidence to the dashboard", async ({ page }) => {
  await open(page, "/dashboard");
  await page.getByRole("link", { name: /^Review changes for / }).first().click();
  await expect(page.getByRole("region", { name: "Evidence ledger" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/dashboard");
  await expect(heading(page, "Dashboard")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Review changes for / }).first()).toBeVisible();
});
