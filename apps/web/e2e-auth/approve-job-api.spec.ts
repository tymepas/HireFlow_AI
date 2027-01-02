import { jobDescriptionText } from "@hireflow/shared/fixtures";
import { expect, test } from "@playwright/test";
import { outsider, signIn } from "./sign-in";

// Nothing is simulated here: the real API creates, analyzes and approves the job, with mock AI.
test("corrects and approves real requirements, and refuses an outdated tab", async ({ page }) => {
  await page.goto("/sign-in?next=%2Fjobs%2Fnew");
  await signIn(page, outsider);
  await page.getByLabel("Job title").fill("Backend Engineer for approval");
  await page.getByLabel("Job description").fill(jobDescriptionText);
  await page.getByRole("button", { name: "Create Job" }).click();
  await page.goto("/jobs");
  await page.getByRole("link", { name: "Backend Engineer for approval" }).click();
  await page.getByRole("button", { name: "Analyze JD" }).click();

  const list = page.getByRole("region", { name: "Requirements found" });
  const items = list.getByRole("listitem");
  await expect(items).toHaveCount(5);
  const stale = await page.context().newPage();
  await stale.goto(page.url());
  const staleApprove = stale.getByRole("button", { name: "Approve 5 requirements" });
  await expect(staleApprove).toBeVisible();

  // A draft takes no resumes, and the page says what to do instead.
  const candidates = await page.context().newPage();
  await candidates.goto("/candidates");
  const chooseJob = async () => candidates.getByLabel("Job", { exact: true }).selectOption({ label: "Backend Engineer for approval" });
  await chooseJob();
  await expect(candidates.getByText("Approve this job's requirements before adding resumes")).toBeVisible();
  await expect(candidates.getByLabel(/Choose resumes/)).toHaveCount(0);

  // A word that is not in the description is refused, and nothing is approved.
  await items.nth(1).getByRole("button", { name: /^Correct/ }).click();
  const field = items.nth(1).getByLabel("Requirement", { exact: true });
  await field.fill("Oracle administration");
  await items.nth(4).getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("button", { name: "Approve 4 requirements" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Not approved.");
  await expect(field).toHaveAttribute("aria-invalid", "true");

  await field.fill("PostgreSQL schema design");
  await page.getByRole("button", { name: "Approve 4 requirements" }).click();
  await expect(list).toContainText("Approved.");

  await candidates.reload();
  await chooseJob();
  await expect(candidates.getByLabel(/Choose resumes/)).toBeAttached();
  await candidates.close();

  await page.reload();
  await expect(items).toHaveCount(4);
  await expect(items.nth(1).getByRole("heading")).toHaveText("PostgreSQL schema design");
  await expect(page.getByRole("main").getByText("Ready", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);

  await staleApprove.click();
  await expect(stale.getByRole("main").getByRole("alert")).toContainText("already approved");
  await expect(stale.getByRole("region", { name: "Requirements found" }).getByRole("listitem")).toHaveCount(4);

  await page.goto("/reports");
  await expect(page.getByText("Approved a job's requirements").first()).toBeVisible();
});
