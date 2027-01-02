import { jobDescriptionText } from "@hireflow/shared/fixtures";
import { expect, test } from "@playwright/test";
import { outsider, signIn } from "./sign-in";

// Nothing is simulated here: the real API creates and analyzes the job, with mock AI. It
// uses the other workspace, because the newest job is the default on the recruiter's pages.
test("creates a job, analyzes it and finds the same requirements after a reload", async ({ page }) => {
  await page.goto("/sign-in?next=%2Fjobs%2Fnew");
  await signIn(page, outsider);
  await page.getByLabel("Job title").fill("Backend Engineer for analysis");
  await page.getByLabel("Job description").fill(jobDescriptionText);
  await page.getByRole("button", { name: "Create Job" }).click();
  await page.goto("/jobs");
  await page.getByRole("link", { name: "Backend Engineer for analysis" }).click();

  const main = page.getByRole("main");
  const requirements = page.getByRole("region", { name: "Requirements found" });
  await expect(requirements).toContainText("No requirements have been found");
  // A second tab that still shows the job as it was before the analysis.
  const stale = await page.context().newPage();
  await stale.goto(page.url());
  const staleButton = stale.getByRole("button", { name: "Analyze JD" });
  await expect(staleButton).toBeVisible();

  await main.getByRole("button", { name: "Analyze JD" }).click();
  await expect(main.getByRole("status")).toHaveText(
    "Analysis finished. 5 requirements found, waiting for a recruiter's approval.",
  );
  await expect(requirements).toContainText("Awaiting approval.");
  await expect(main.getByText("Draft", { exact: true })).toBeVisible();
  const quotes = await requirements.getByRole("blockquote").allTextContents();
  expect(quotes).toHaveLength(5);
  for (const quote of quotes) expect(jobDescriptionText).toContain(quote);

  await page.reload();
  await expect(requirements.getByRole("blockquote")).toHaveText(quotes);
  // This tab may replace them, because it shows them.
  await expect(main.getByRole("button", { name: "Analyze JD again" })).toBeVisible();

  // The stale tab may not. The API refuses, and the tab catches up.
  await staleButton.click();
  await expect(stale.getByRole("region", { name: "Requirements found" }).getByRole("blockquote")).toHaveText(quotes);
  await expect(stale.getByRole("main").getByRole("status")).toContainText("5 requirements found");
  await expect(stale.getByRole("main").getByRole("alert")).toBeHidden();

  // Both tabs show the same list now. Once this one has replaced it, the other may not.
  const answers: number[] = [];
  const lists: string[][] = [];
  for (const tab of [page, stale]) {
    tab.on("response", async (response) => {
      if (response.request().method() !== "POST" || !response.url().endsWith("/analyze")) return;
      answers.push(response.status());
      if (response.ok()) lists.push((await response.json()).requirements.map(({ id }: { id: string }) => id));
    });
  }
  await main.getByRole("button", { name: "Analyze JD again" }).click();
  await expect.poll(() => answers).toEqual([200]);
  await expect(main.getByRole("status")).toContainText("5 requirements found");
  await expect(requirements.getByRole("blockquote")).toHaveText(quotes);

  const staleAgain = stale.getByRole("button", { name: "Analyze JD again" });
  const reloaded = stale.waitForResponse(
    (response) => response.request().method() === "GET" && /\/jobs\/[^/?]+$/.test(response.url()),
  );
  await staleAgain.click();
  await expect.poll(() => answers).toEqual([200, 409]);
  // The list from the first tab is still there, under the same IDs, and this tab shows it.
  const { requirements: current } = await (await reloaded).json();
  expect(current.map(({ id }: { id: string }) => id)).toEqual(lists[0]);
  await expect(stale.getByRole("main").getByRole("alert")).toBeHidden();

  // So now it may replace it.
  await staleAgain.click();
  await expect.poll(() => answers).toEqual([200, 409, 200]);
});

test("shows the real lines that the API discarded, until the page is reloaded", async ({ page }) => {
  const refused = "Must be a young unmarried male under 30.";
  await page.goto("/sign-in?next=%2Fjobs%2Fnew");
  await signIn(page, outsider);
  await page.getByLabel("Job title").fill("Engineer with a discarded line");
  await page.getByLabel("Job description").fill(`Requirements\n- Rust\n- ${refused}`);
  await page.getByRole("button", { name: "Create Job" }).click();
  await page.goto("/jobs");
  await page.getByRole("link", { name: "Engineer with a discarded line" }).click();
  await page.getByRole("button", { name: "Analyze JD" }).click();

  const notAccepted = page.getByRole("region", { name: "Not accepted as requirements" });
  await expect(notAccepted.getByRole("blockquote")).toHaveText([refused]);
  const requirements = page.getByRole("region", { name: "Requirements found" });
  await expect(requirements.getByRole("blockquote")).toHaveText(["Rust"]);
  await expect(page.locator("mark")).toHaveText([refused]);

  await page.reload();
  await expect(requirements.getByRole("blockquote")).toHaveText(["Rust"]);
  await expect(notAccepted).toBeHidden();
});
