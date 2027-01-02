import { expect, test, type Page } from "@playwright/test";

// This account exists only in apps/api/test/support/users.ts. The seeded story has
// one candidate, Asha, with every suggestion still waiting for review.
const recruiter = { email: "recruiter@example.com", password: "test-recruiter-password" };

async function openQuestions(page: Page) {
  await page.goto("/sign-in?next=/candidates");
  await page.getByLabel("Email").fill(recruiter.email);
  await page.getByLabel("Password").fill(recruiter.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Ask about candidates" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ask about candidates" })).toBeVisible();
}
async function ask(page: Page, question: string) {
  await page.getByLabel("Your question").fill(question);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
}

test("an answer shows where each statement comes from", async ({ page }) => {
  await openQuestions(page);
  await expect(page.getByText(/Demo mode: questions are matched by keywords/)).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Examples" })).toBeVisible();
  await page.getByRole("button", { name: "Which resumes have not been processed?" }).click();
  await expect(page.getByText(/Every resume here has been read|has not been read/)).toBeVisible();

  await ask(page, "Who mentions TypeScript?");
  await expect(page.getByRole("heading", { name: "Answer" })).toBeVisible();
  const asha = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Asha Example" }) });
  await asha.first().getByText(/source passage/).first().click();
  await expect(asha.first().getByText(/Built and maintained TypeScript APIs/).first()).toBeVisible();
  await expect(page.getByText("Listed alphabetically. The order is not a ranking.")).toBeVisible();
  await expect(page.getByText("What this does not tell you")).toBeVisible();

  await asha.first().getByRole("link", { name: "Asha Example" }).click();
  await expect(page.getByRole("heading", { name: "Evidence ledger" })).toBeVisible();
});

test("a ranking question is declined, and an alternative works", async ({ page }) => {
  await openQuestions(page);
  await ask(page, "Who is the best candidate?");
  await expect(page.getByRole("heading", { name: "HireFlow does not answer this" })).toBeVisible();
  await expect(page.getByText(/does not rank, score or compare/)).toBeVisible();
  await page.getByRole("button", { name: "Which candidates mention TypeScript APIs?" }).click();
  await expect(page.getByRole("heading", { name: /Answer|Nothing found/ })).toBeVisible();
});

test("a failed question can be asked again", async ({ page }) => {
  await openQuestions(page);
  await page.route("**/candidate-queries", (route) => route.abort());
  await ask(page, "Who mentions PostgreSQL?");
  await expect(page.getByText("Could not reach the HireFlow API")).toBeVisible();
  await page.unroute("**/candidate-queries");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Answer" })).toBeVisible();
});

test("the question page fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openQuestions(page);
  await ask(page, "Who mentions PostgreSQL?");
  await expect(page.getByRole("heading", { name: "Answer" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
