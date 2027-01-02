import { expect, test, type Page } from "@playwright/test";
import { outsider, signIn } from "./sign-in";

// The real API and database create these jobs. Only the way back is broken, where a test says
// so. It uses the other workspace, because the newest job is the default on the recruiter's pages.
const JOBS = /\/api\/v1\/jobs(\?|$)/;
const DESCRIPTION = "Build APIs.";

async function openForm(page: Page) {
  await page.goto("/sign-in?next=%2Fjobs%2Fnew");
  await signIn(page, outsider);
  await expect(page.getByRole("heading", { level: 1, name: "Create job" })).toBeVisible();
}
async function fill(page: Page, title: string) {
  await page.getByLabel("Job title").fill(title);
  await page.getByLabel("Job description").fill(DESCRIPTION);
}
const submit = (page: Page) => page.getByRole("button", { name: "Create Job" }).click();
/** What the API has, as the list of jobs shows it. */
async function expectJobs(page: Page, title: string, count: number) {
  await page.goto("/jobs");
  await expect(page.getByRole("heading", { level: 3, name: title, exact: true })).toHaveCount(count);
}
/** The API saves the next job, but its answer never reaches the page. */
async function loseNextAnswer(page: Page) {
  const statuses: number[] = [];
  await page.route(
    JOBS,
    async (route) => {
      const response = await route.fetch();
      statuses.push(response.status());
      await route.abort();
    },
    { times: 1 },
  );
  return statuses;
}
const unconfirmed = (page: Page) =>
  page.getByText("We could not confirm whether this job was created.");

test("repeated Enter creates one job", async ({ page }) => {
  const title = "Engineer by repeated Enter";
  await openForm(page);
  await fill(page, title);
  await page.getByLabel("Job title").focus();
  for (let press = 0; press < 5; press++) await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/jobs");
  await expectJobs(page, title, 1);
});

test("trying again after a lost answer does not create a second job", async ({ page }) => {
  const title = "Engineer with a lost answer";
  await openForm(page);
  const statuses = await loseNextAnswer(page);
  await fill(page, title);
  await submit(page);
  await expect(unconfirmed(page)).toBeVisible();
  // The job does exist by now.
  expect(statuses).toEqual([201]);
  await submit(page);
  await expect(page).toHaveURL("/jobs");
  await expectJobs(page, title, 1);
});

test("neither does entering the same details after a reload", async ({ page }) => {
  const title = "Engineer after a reload";
  await openForm(page);
  const statuses = await loseNextAnswer(page);
  await fill(page, title);
  await submit(page);
  await expect(unconfirmed(page)).toBeVisible();
  expect(statuses).toEqual([201]);
  await page.reload();
  await expect(page.getByLabel("Job title")).toHaveValue("");
  await fill(page, title);
  await submit(page);
  await expect(page).toHaveURL("/jobs");
  await expectJobs(page, title, 1);
});

test("a deliberate second job with the same details is created", async ({ page }) => {
  const title = "Engineer for two openings";
  await openForm(page);
  for (const count of [1, 2]) {
    await fill(page, title);
    await submit(page);
    await expect(page).toHaveURL("/jobs");
    await expectJobs(page, title, count);
    await page.goto("/jobs/new");
  }
});

test.describe("returning to the form while the first request is still running", () => {
  const SAFE = "Sending the same details again is safe";
  const goBack = async (page: Page) => {
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL("/dashboard");
    await page.goBack();
  };
  const signInAgain = async (page: Page) => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    await signIn(page, outsider);
  };

  /** The API saves the next job at once, but the page gets the answer only after `release`. */
  async function delayNextAnswer(page: Page) {
    const keys: string[] = [];
    page.on("request", (sent) => {
      if (sent.method() === "POST" && JOBS.test(sent.url())) {
        keys.push(sent.postDataJSON().idempotencyKey);
      }
    });
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    const statuses: number[] = [];
    await page.route(
      JOBS,
      async (route) => {
        const response = await route.fetch();
        statuses.push(response.status());
        await released;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    return { keys, statuses, release: () => release() };
  }
  async function submitAndReturn(page: Page, title: string, comeBack: (page: Page) => Promise<void>) {
    await openForm(page);
    const delayed = await delayNextAnswer(page);
    await fill(page, title);
    await submit(page);
    await expect(page.getByRole("button", { name: "Creating…" })).toBeVisible();
    await comeBack(page);
    await expect(page.getByText(SAFE)).toBeVisible();
    await expect(page.getByLabel("Job title")).toHaveValue(title);
    await expect.poll(() => delayed.statuses).toEqual([201]);
    return delayed;
  }

  for (const [name, comeBack] of [
    ["with Back", goBack],
    ["by signing out and in again", signInAgain],
  ] as const) {
    test(`${name}: its success empties the form, and no second job can be sent`, async ({ page }) => {
      const title = `Engineer confirmed late ${name}`;
      const { keys, release } = await submitAndReturn(page, title, comeBack);
      release();
      await expect(page.getByText(`Job created: “${title}”, which you sent earlier.`)).toBeVisible();
      await expect(page.getByText(SAFE)).toBeHidden();
      await expect(page.getByText("The details you entered before are back.")).toBeHidden();
      await expect(page.getByLabel("Job title")).toHaveValue("");
      await expect(page.getByLabel("Job description")).toHaveValue("");

      await submit(page);
      await expect(page.getByText("Enter a job title.")).toBeVisible();
      expect(keys).toHaveLength(1);
      await expectJobs(page, title, 1);
    });

    test(`${name}: a retry before its success uses the same key`, async ({ page }) => {
      const title = `Engineer retried early ${name}`;
      const { keys, release } = await submitAndReturn(page, title, comeBack);
      await submit(page);
      await expect(page).toHaveURL("/jobs");
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
      release();
      await expectJobs(page, title, 1);
    });
  }

  test("details that are entered after the confirmation are a new job", async ({ page }) => {
    const title = "Engineer for a later opening";
    const { keys, release } = await submitAndReturn(page, title, goBack);
    release();
    await expect(page.getByText(/Job created/)).toBeVisible();
    await fill(page, title);
    await submit(page);
    await expect(page).toHaveURL("/jobs");
    expect(new Set(keys).size).toBe(2);
    await expectJobs(page, title, 2);
  });
});
