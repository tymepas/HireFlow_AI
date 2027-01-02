import { Buffer } from "node:buffer";
import { expect, test, type Page } from "@playwright/test";

// This account exists only in apps/api/test/support/users.ts.
const recruiter = { email: "recruiter@example.com", password: "test-recruiter-password" };
const RESUME = "Ira Interviewee\nExperience\nBackend Engineer, Example Ltd (2019 - Present)\n- Built billing reports";

async function signIn(page: Page, next: string) {
  await page.goto(`/sign-in?next=${next}`);
  await page.getByLabel("Email").fill(recruiter.email);
  await page.getByLabel("Password").fill(recruiter.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("from an interview question to approved evidence, a follow-up and a report", async ({ page }) => {
  test.setTimeout(60_000);
  await signIn(page, "/candidates");
  await page.getByLabel(/Choose resumes/).setInputFiles([
    { name: "ira.txt", mimeType: "text/plain", buffer: Buffer.from(RESUME) },
  ]);
  await expect(page.getByText("Ready: Ira Interviewee")).toBeVisible();
  await page.getByRole("link", { name: "Ira Interviewee" }).click();
  await page.getByRole("link", { name: "Prepare an interview" }).click();
  await expect(page.getByLabel("Candidate")).toHaveValue(/.+/);
  await expect(page.getByLabel("Candidate").locator("option:checked")).toHaveText("Ira Interviewee");
  await page.getByRole("button", { name: "Start interview" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Ira Interviewee" })).toBeVisible();
  await page.getByRole("button", { name: "Write questions" }).click();
  const questions = page.getByRole("region", { name: "Questions and notes" });
  const question = questions
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: /work that involved Kubernetes operations/ }) });
  await expect(question.getByText(/does not mean the candidate lacks it/)).toBeVisible();

  await question
    .getByLabel("What did the candidate say?")
    .fill("Deployed two services to a managed Kubernetes cluster last year. Did not manage the cluster itself.");
  await question.getByRole("button", { name: "Save note" }).click();
  await question.getByRole("button", { name: "Find evidence in note" }).click();
  await expect(question.getByText(/1 suggestion is waiting for your review/)).toBeVisible();
  await question.getByRole("link", { name: "Review in the ledger" }).click();

  // The suggestion quotes the note, and the ledger still says missing.
  const entry = page
    .getByRole("region", { name: "Evidence ledger" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { level: 3, name: /Kubernetes operations/ }) });
  await expect(entry.getByText("No evidence has been approved")).toBeVisible();
  await expect(entry.getByText("Interview note", { exact: true })).toBeVisible();
  await entry.getByRole("button", { name: "Approve" }).click();
  await expect(entry.getByRole("heading", { name: "Suggested change" })).toBeHidden();
  await expect(entry.getByText("Partial", { exact: true })).toBeVisible();
  await entry.getByText("History").click();
  await expect(entry.getByText(/Version 2, .*approved by you/)).toBeVisible();

  await question.getByRole("button", { name: "Write a follow-up" }).click();
  await expect(question.getByText("Follow-up: Kubernetes operations")).toBeVisible();
  await expect(question.getByRole("heading", { name: /You said "Deployed two services/ })).toBeVisible();

  await page.getByRole("button", { name: "Create report" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Evaluation report: Ira Interviewee" }),
  ).toBeVisible();
  await expect(page.getByText(/1 partial/)).toBeVisible();
  await expect(page.getByText(/Kubernetes operations: only partly covered/)).toBeVisible();
  await expect(page.getByText(/does not score or recommend anyone/)).toBeVisible();

  await page.goto("/reports");
  await expect(page.getByText("Saved a report").first()).toBeVisible();
  await expect(page.getByText("Interview intelligence agent").first()).toBeVisible();
  await page.getByLabel("Show").selectOption("Reports");
  await expect(page.getByText("Added an interview note")).toHaveCount(0);
  await page.getByRole("link", { name: "Open report" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: /Ira Interviewee/ })).toBeVisible();

  // A later visit finds the interview again. Every page fits a phone.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await fits(page)).toBe(0);
  await page.goto("/interviews");
  await expect(page.getByText("Report saved").first()).toBeVisible();
  expect(await fits(page)).toBe(0);
  await page.getByRole("link", { name: /Ira Interviewee: Technical interview/ }).click();
  await expect(question.getByText("Follow-up: Kubernetes operations")).toBeVisible();
  expect(await fits(page)).toBe(0);
  await page.goto("/reports");
  await expect(page.getByText("Saved a report").first()).toBeVisible();
  expect(await fits(page)).toBe(0);
});

test("a note that could not be saved stays in the field", async ({ page }) => {
  await signIn(page, "/interviews");
  await page.getByRole("button", { name: "Start interview" }).click();
  await expect(page.getByRole("heading", { name: "Questions and notes" })).toBeVisible();
  await page.route("**/notes", (route) => route.abort());
  const field = page.getByLabel("Anything that no question covers");
  await field.fill("Prefers mornings for the next call.");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByText("Could not reach the HireFlow API")).toBeVisible();
  await expect(field).toHaveValue("Prefers mornings for the next call.");
  await page.unroute("**/notes");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(field).toHaveValue("");
  await expect(page.getByText("Prefers mornings for the next call.")).toBeVisible();
});
