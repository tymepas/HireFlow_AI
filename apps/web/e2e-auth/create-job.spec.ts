import { Buffer } from "node:buffer";
import type { ApiErrorCode } from "@hireflow/shared";
import { jobFixture } from "@hireflow/shared/fixtures";
import { expect, test, type BrowserContext, type Locator, type Page, type Request, type Route } from "@playwright/test";
import { outsider, recruiter, signIn } from "./sign-in";

const JOBS = /\/api\/v1\/jobs(\?|$)/;
const txt = (content: string, name = "job.txt", mimeType = "text/plain") => ({
  name,
  mimeType,
  buffer: Buffer.from(content),
});
const fields = (page: Page) => ({
  title: page.getByLabel("Job title"),
  department: page.getByLabel("Department"),
  location: page.getByLabel("Location"),
  description: page.getByLabel("Job description"),
  file: page.getByLabel("Choose a .txt file"),
  submit: page.getByRole("button", { name: "Create Job" }),
});

type Answer = (route: Route) => Promise<void>;

/**
 * The jobs endpoints are answered here, in the browser. No request reaches the API and
 * no job is created, so these tests cover the form and not the server. Each POST takes
 * the next answer, and one that was not planned fails the test.
 */
async function mockJobs(page: Page, ...answers: Answer[]) {
  const sent: unknown[] = [];
  const keys: string[] = [];
  const listed = { items: [] as unknown[] };
  await page.route(JOBS, async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { ...listed, nextCursor: null } });
    }
    // Every request has a key. The other fields are what the user entered.
    const { idempotencyKey, ...details } = route.request().postDataJSON();
    expect(idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    keys.push(idempotencyKey);
    sent.push(details);
    const answer = answers[sent.length - 1];
    expect(answer, `unplanned POST number ${sent.length}`).toBeDefined();
    return answer?.(route);
  });
  return { sent, keys, listed };
}

const created: Answer = (route) =>
  route.fulfill({
    status: 201,
    json: { ...jobFixture, ...route.request().postDataJSON(), status: "DRAFT" },
  });
const refuse =
  (status: number, code: ApiErrorCode, details?: { path: string; message: string }[]): Answer =>
  (route) =>
    route.fulfill({
      status,
      json: { error: { code, message: "From the server", requestId: "request-1", details } },
    });
/** Holds an answer back until `release` is called. */
function hold(answer: Answer) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  return {
    release: () => release(),
    answer: async (route: Route) => {
      await held;
      await answer(route);
    },
  };
}

async function openForm(page: Page, ...answers: Answer[]) {
  const mock = await mockJobs(page, ...answers);
  await page.goto("/sign-in?next=/jobs/new");
  await signIn(page, recruiter);
  await expect(page.getByRole("heading", { level: 1, name: "Create job" })).toBeVisible();
  return { ...fields(page), ...mock };
}

const DETAILS = {
  title: "Backend Engineer",
  department: "Platform",
  location: "Pune",
  description: "Build APIs.",
};
type Form = ReturnType<typeof fields>;
async function fill(form: Form) {
  for (const name of ["title", "department", "location", "description"] as const) {
    await form[name].fill(DETAILS[name]);
  }
}
async function expectKept(form: Form) {
  for (const name of ["title", "department", "location", "description"] as const) {
    await expect(form[name]).toHaveValue(DETAILS[name]);
  }
}
const UNCONFIRMED = "We could not confirm whether this job was created.";
const jobCreated = (page: Page, title = DETAILS.title) =>
  page.getByText(`Job created: “${title}”, which you sent earlier.`);
const RESTORED = "The details you entered before are back.";
const DISMISS = "I've checked Jobs — dismiss this warning";
const dismissButton = (within: Page | Locator) =>
  within.getByRole("button", { name: DISMISS, exact: true });
/** Next.js adds its own empty alert for page changes. */
const alerts = (page: Page) => page.getByRole("main").getByRole("alert");

/** Sends the form and waits until the request is on its way. */
async function startCreating(page: Page, form: Form) {
  await fill(form);
  await form.submit.click();
  await expect(page.getByRole("button", { name: "Creating…" })).toBeVisible();
}
/** Runs `release`, then gives the page time for a wrong reaction to the late answer. */
async function answerLate(page: Page, release: () => void) {
  const isCreate = (request: Request) => request.method() === "POST" && JOBS.test(request.url());
  const ended = Promise.race([
    page.waitForEvent("requestfinished", isCreate),
    page.waitForEvent("requestfailed", isCreate),
  ]);
  release();
  await ended;
  await page.waitForTimeout(500);
}
const ME = "**/api/v1/me";
/** From the next sign-in, the user is a member of another workspace. */
const useSecondWorkspace = (page: Page) =>
  page.route(ME, async (route) => {
    const response = await route.fetch();
    const me = await response.json();
    me.workspaces[0] = {
      ...me.workspaces[0],
      id: "00000000-0000-4000-8000-0000000000aa",
      name: "Second Workspace",
    };
    await route.fulfill({ response, json: me });
  });
/** Ends the session from a second tab, without touching the form. */
async function signOutElsewhere(page: Page, context: BrowserContext) {
  const other = await context.newPage();
  await other.goto("/account");
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fjobs%2Fnew/);
  return other;
}

test("opens from the Jobs page, and Cancel goes back", async ({ page }) => {
  await openForm(page);
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL("/jobs");
  await expect(page.getByRole("heading", { name: "No jobs yet" })).toBeVisible();
  await page.getByRole("link", { name: "Create Job" }).first().click();
  await expect(page).toHaveURL("/jobs/new");
  await expect(fields(page).title).toHaveValue("");
});

test("asks for a title and a description, then clears each message", async ({ page }) => {
  const form = await openForm(page);
  await expect(form.title).not.toHaveAttribute("aria-invalid");
  await form.submit.click();
  await expect(form.title).toBeFocused();
  await expect(form.title).toHaveAccessibleDescription("Enter a job title.");
  await expect(form.description).toHaveAccessibleDescription(/Enter a job description\./);
  await expect(form.department).not.toHaveAttribute("aria-invalid");

  await form.title.fill("Backend Engineer");
  await expect(page.getByText("Enter a job title.")).toBeHidden();
  await form.submit.click();
  await expect(form.description).toBeFocused();
  await form.description.fill("Build APIs.");
  await expect(page.getByText("Enter a job description.")).toBeHidden();
});

test("says when text is too long, without cutting it", async ({ page }) => {
  const form = await openForm(page);
  for (const [field, name, max] of [
    [form.title, "Job title", 200],
    [form.department, "Department", 120],
    [form.location, "Location", 120],
  ] as const) {
    const message = page.getByText(`${name} must be ${max} characters or fewer.`);
    await field.fill("a".repeat(max + 1));
    await expect(message).toBeVisible();
    await expect(field).toHaveValue("a".repeat(max + 1));
    await field.fill("a".repeat(max));
    await expect(message).toBeHidden();
  }

  await expect(page.getByText("0 / 50,000 characters")).toBeVisible();
  await form.description.fill("a".repeat(50_001));
  await expect(page.getByText("50,001 / 50,000 characters")).toBeVisible();
  await expect(form.description).toHaveAccessibleDescription(/must be 50,000 characters or fewer/);
  await form.submit.click();
  await expect(form.description).toBeFocused();
  expect(form.sent).toEqual([]);
});

test("fills the description from a .txt file and refuses other files", async ({ page }) => {
  const form = await openForm(page);
  await form.file.setInputFiles(txt("Role\r\nBuild APIs."));
  await expect(form.description).toHaveValue("Role\nBuild APIs.");
  await expect(page.getByText("Added the text from job.txt.")).toBeVisible();
  await expect(page.getByText("16 / 50,000 characters")).toBeVisible();

  for (const [file, message] of [
    [txt("%PDF-1.7", "job.pdf", "application/pdf"), /job\.pdf: Choose a plain text/],
    [txt("a".repeat(50_001), "long.txt"), /long\.txt: This file is longer than 50,000/],
  ] as const) {
    await form.file.setInputFiles(file);
    await expect(page.getByText(message)).toBeVisible();
    await expect(form.file).toHaveAttribute("aria-invalid", "true");
    await expect(form.description).toHaveValue("Role\nBuild APIs.");
  }

  // The text stays editable, and editing it clears the note about the file.
  await form.description.fill("Role");
  await expect(page.getByText(/long\.txt/)).toBeHidden();
});

test("sends the job once, then opens a list that shows it", async ({ page }) => {
  const { answer, release } = hold(created);
  const form = await openForm(page, answer);
  await fill(form);
  await form.title.fill("  Backend Engineer ");
  await form.department.fill(" ");
  await form.submit.click();

  const pending = page.getByRole("button", { name: "Creating…" });
  await expect(pending).toHaveAttribute("aria-disabled", "true");
  await expect(pending).toBeFocused();
  await expect(page.getByText("Creating the job…")).toBeVisible();
  await expect(form.title).not.toBeEditable();
  await expect(form.file).toBeDisabled();
  await expect(page).toHaveURL("/jobs/new");

  form.listed.items = [{ ...jobFixture, title: "Backend Engineer", status: "DRAFT" }];
  release();
  await expect(page).toHaveURL("/jobs");
  await expect(page.getByRole("heading", { level: 3, name: "Backend Engineer" })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  expect(form.sent).toEqual([{ ...DETAILS, department: null }]);
});

test("replaces the form in the history, and starts the next one empty", async ({ page }) => {
  const form = await openForm(page, created);
  await page.getByRole("link", { name: "Cancel" }).click();
  await page.getByRole("link", { name: "Create Job" }).first().click();
  await fill(form);
  await form.submit.click();
  await expect(page).toHaveURL("/jobs");
  await page.goBack();
  await expect(page).toHaveURL("/jobs");
  // The entry of the form that was cancelled first. Opening it does not drop a draft.
  await page.goBack();
  await expect(page).toHaveURL("/jobs/new");
  await expect(form.title).toHaveValue("");
  await expect(form.description).toHaveValue("");
  await expect(page.getByText(RESTORED)).toBeHidden();
});

test("Cancel drops the details, also for the Back button", async ({ page }) => {
  const form = await openForm(page);
  await fill(form);
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL("/jobs");
  await page.goBack();
  await expect(page).toHaveURL("/jobs/new");
  await expect(form.title).toHaveValue("");
  await expect(page.getByText(RESTORED)).toBeHidden();
});

for (const [name, click] of [
  ["Ctrl or Cmd", { modifiers: ["ControlOrMeta"] }],
  ["Shift", { modifiers: ["Shift"] }],
  ["the middle button", { button: "middle" }],
] as [string, { modifiers?: ("ControlOrMeta" | "Shift")[]; button?: "middle" }][]) {
  test(`opening Cancel elsewhere with ${name} keeps this form's details`, async ({
    page,
    context,
  }) => {
    const form = await openForm(page);
    await fill(form);
    const [opened] = await Promise.all([
      context.waitForEvent("page"),
      page.getByRole("link", { name: "Cancel" }).click(click),
    ]);
    await expect(opened).toHaveURL("/jobs");
    await opened.close();
    await expectKept(form);
    // No edit in between, which would keep the draft again.
    await signOutElsewhere(page, context);
    await signIn(page, recruiter);
    await expect(page.getByText(RESTORED)).toBeVisible();
    await expectKept(form);
  });
}

test("cannot be cancelled while the request runs", async ({ page }) => {
  const { answer, release } = hold(refuse(403, "FORBIDDEN"));
  const form = await openForm(page, answer);
  await startCreating(page, form);
  const cancel = page.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeDisabled();
  await expect(cancel).toHaveAccessibleDescription(/cannot be cancelled now.*does not stop it/);
  await expect(page.getByText(/leaving this page does not stop it/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Cancel" })).toHaveCount(0);
  await cancel.click({ force: true });
  await page.waitForTimeout(300);
  await expect(page).toHaveURL("/jobs/new");
  await expect(page.getByRole("button", { name: "Creating…" })).toBeVisible();

  release();
  await expect(alerts(page)).toHaveText(/do not have access/);
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL("/jobs");
  expect(form.sent).toHaveLength(1);
});

test.describe("while a file is being read", () => {
  /** Files are read only when `finish` names them, so each test decides the order. */
  async function holdReads(page: Page) {
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function (this: File) {
        await new Promise<void>((resolve) => {
          window.addEventListener(`test:read:${this.name}`, () => resolve(), { once: true });
        });
        const bytes = await read.call(this);
        // After the form has handled the text, and React has shown it.
        setTimeout(() => document.body.setAttribute("data-read", this.name), 100);
        return bytes;
      };
    });
    return async (name: string) => {
      await page.evaluate((file) => window.dispatchEvent(new Event(`test:read:${file}`)), name);
      await expect(page.locator("body")).toHaveAttribute("data-read", name);
    };
  }
  const reading = (page: Page, name: string) => page.getByText(`Reading ${name}…`);

  for (const [name, order] of [
    ["the older one ends last", ["new.txt", "old.txt"]],
    ["the older one ends first", ["old.txt", "new.txt"]],
  ] as const) {
    test(`a newer file wins when ${name}`, async ({ page }) => {
      const form = await openForm(page);
      const finish = await holdReads(page);
      await form.file.setInputFiles(txt("Old text.", "old.txt"));
      await expect(reading(page, "old.txt")).toBeVisible();
      await form.file.setInputFiles(txt("New text.", "new.txt"));
      await expect(reading(page, "new.txt")).toBeVisible();
      for (const file of order) {
        await finish(file);
        await expect(form.description).not.toHaveValue("Old text.");
      }
      await expect(form.description).toHaveValue("New text.");
      await expect(page.getByText("Added the text from new.txt.")).toBeVisible();
      await expect(page.getByText(/old\.txt/)).toBeHidden();
    });
  }

  test("the error of an older file is not shown", async ({ page }) => {
    const form = await openForm(page);
    const finish = await holdReads(page);
    await form.file.setInputFiles(txt("PK\0\0", "old.txt"));
    await form.file.setInputFiles(txt("New text.", "new.txt"));
    await finish("new.txt");
    await finish("old.txt");
    await expect(form.description).toHaveValue("New text.");
    await expect(alerts(page)).toHaveCount(0);
  });

  test("an edit of the description wins over the file", async ({ page }) => {
    const form = await openForm(page, created);
    await fill(form);
    const finish = await holdReads(page);
    await form.file.setInputFiles(txt("File text.", "late.txt"));
    await expect(reading(page, "late.txt")).toBeVisible();
    // Another field has nothing to do with the file.
    await form.location.fill("Mumbai");
    await expect(reading(page, "late.txt")).toBeVisible();
    await form.description.fill("Typed text.");
    await expect(reading(page, "late.txt")).toBeHidden();
    await finish("late.txt");
    await expect(form.description).toHaveValue("Typed text.");
    await expect(page.getByText(/late\.txt/)).toBeHidden();
    await form.submit.click();
    await expect(page).toHaveURL("/jobs");
    expect(form.sent).toEqual([{ ...DETAILS, location: "Mumbai", description: "Typed text." }]);
  });

  test("the job cannot be created until the text is there", async ({ page }) => {
    const form = await openForm(page, created);
    await fill(form);
    const finish = await holdReads(page);
    // In one task: the form is sent before React can show that a file is being read.
    await form.file.evaluate((input: HTMLInputElement) => {
      const files = new DataTransfer();
      files.items.add(new File(["File text."], "late.txt", { type: "text/plain" }));
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.form?.requestSubmit();
    });
    await expect(form.submit).toHaveAttribute("aria-disabled", "true");
    await expect(form.submit).toHaveAccessibleDescription(/Reading late\.txt….*create the job after that/);
    await form.submit.click({ force: true });
    await form.title.press("Enter");
    await page.waitForTimeout(300);
    expect(form.sent).toEqual([]);

    await finish("late.txt");
    await expect(form.description).toHaveValue("File text.");
    await expect(form.submit).not.toHaveAttribute("aria-disabled");
    // Nothing was sent by itself.
    expect(form.sent).toEqual([]);
    await form.submit.click();
    await expect(page).toHaveURL("/jobs");
    expect(form.sent).toEqual([{ ...DETAILS, description: "File text." }]);
  });
});

test("uses one key for the same details, and a new one once the job is created", async ({ page }) => {
  const lost: Answer = (route) => route.abort();
  const form = await openForm(page, lost, refuse(403, "FORBIDDEN"), lost, created, created);
  await fill(form);
  await form.submit.click();
  await expect(page.getByText(UNCONFIRMED)).toBeVisible();
  await expect(alerts(page)).toContainText("Sending the same details again is safe");
  await form.submit.click();
  await expect(page.getByText(/do not have access/)).toBeVisible();
  // Other details are another job. Then back to the first ones.
  await form.title.fill("Another job");
  await form.submit.click();
  await expect(alerts(page)).toHaveCount(2);
  await form.title.fill(DETAILS.title);
  await form.submit.click();
  await expect(page).toHaveURL("/jobs");
  await page.getByRole("link", { name: "Create Job" }).first().click();
  await expect(page).toHaveURL("/jobs/new");
  // Only the other job is still unconfirmed.
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText("“Another job”");
  await fill(form);
  await form.submit.click();
  await expect(page).toHaveURL("/jobs");
  const [first, refused, other, again, deliberate] = form.keys;
  expect([refused, again]).toEqual([first, first]);
  expect(new Set([first, other, deliberate]).size).toBe(3);
});

test("opens the list when the first request succeeds while its repeat is lost", async ({ page }) => {
  const first = hold(created);
  const repeat = hold((route) => route.abort());
  const form = await openForm(page, first.answer, repeat.answer);
  await startCreating(page, form);
  await page.getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL("/dashboard");
  await page.goBack();
  await expectKept(form);
  await form.submit.click();
  await expect(page.getByRole("button", { name: "Creating…" })).toBeVisible();
  await answerLate(page, first.release);
  repeat.release();
  await expect(page).toHaveURL("/jobs");
  expect(new Set(form.keys).size).toBe(1);
});

test("explains a key that was used for other details, and lets the next try work", async ({ page }) => {
  const form = await openForm(page, refuse(409, "CONFLICT"), created);
  await fill(form);
  await form.submit.click();
  await expect(alerts(page)).toHaveText(/already created a job, and its details are different/);
  await form.submit.click();
  await expect(page).toHaveURL("/jobs");
  expect(new Set(form.keys).size).toBe(2);
});

test("stops waiting for a server that does not answer", async ({ page }) => {
  // Never released: the browser ends this request itself.
  const form = await openForm(page, hold(created).answer, created);
  await page.clock.install();
  await startCreating(page, form);
  await page.clock.runFor(29_000);
  await expect(page.getByRole("button", { name: "Creating…" })).toBeVisible();
  const ended = page.waitForEvent("requestfailed", (request) => request.method() === "POST");
  await page.clock.runFor(1_500);
  await ended;
  await expect(alerts(page)).toContainText(UNCONFIRMED);
  await expect(alerts(page)).toHaveCount(1);
  await expectKept(form);
  expect(form.sent).toHaveLength(1);

  // The lock is released, so the user can leave or send it again, and the draft remembers.
  await expect(page.getByRole("link", { name: "Cancel" })).toBeVisible();
  await page.getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL("/dashboard");
  await page.goBack();
  await expect(page.getByText(UNCONFIRMED)).toBeVisible();
  await expectKept(form);
  await form.submit.click();
  await expect(page).toHaveURL("/jobs");
  expect(form.sent).toHaveLength(2);
});

test("a double click and repeated Enter send one request", async ({ page }) => {
  const { answer, release } = hold(created);
  const form = await openForm(page, answer);
  await fill(form);
  // Both clicks happen in one task, before React can render the pending state.
  await form.submit.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByRole("button", { name: "Creating…" })).toBeVisible();
  // Playwright will not click an aria-disabled button by itself, but a person can.
  await page.getByRole("button", { name: "Creating…" }).dblclick({ force: true });
  await form.title.focus();
  for (let press = 0; press < 3; press++) await page.keyboard.press("Enter");
  expect(form.sent).toHaveLength(1);
  release();
  await expect(page).toHaveURL("/jobs");
  expect(form.sent).toHaveLength(1);
});

test("repeated Enter in a field sends one request", async ({ page }) => {
  const { answer, release } = hold(created);
  const form = await openForm(page, answer);
  await fill(form);
  await form.title.focus();
  for (let press = 0; press < 4; press++) await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Creating…" })).toBeVisible();
  release();
  await expect(page).toHaveURL("/jobs");
  expect(form.sent).toHaveLength(1);
});

test("shows the server's messages on their fields and focuses the first", async ({ page }) => {
  const form = await openForm(
    page,
    refuse(400, "VALIDATION_ERROR", [
      { path: "body.description", message: "Remove the hidden characters." },
      { path: "body.location", message: "Use a known location." },
    ]),
    created,
  );
  await fill(form);
  await form.submit.click();
  await expect(form.location).toBeFocused();
  await expect(form.location).toHaveAttribute("aria-invalid", "true");
  await expect(form.location).toHaveAccessibleDescription("Use a known location.");
  await expect(form.description).toHaveAccessibleDescription(/Remove the hidden characters\./);
  await expect(form.title).not.toHaveAttribute("aria-invalid");
  await expect(alerts(page)).toHaveCount(2);
  await expectKept(form);

  // Correcting one field keeps what was said about the other.
  await form.location.fill("Mumbai");
  await expect(page.getByText("Use a known location.")).toBeHidden();
  await expect(page.getByText("Remove the hidden characters.")).toBeVisible();
  await form.submit.click();
  await expect(page).toHaveURL("/jobs");
  expect(form.sent).toHaveLength(2);
});

test("shows a problem that belongs to no field above the buttons", async ({ page }) => {
  const form = await openForm(
    page,
    refuse(400, "VALIDATION_ERROR", [{ path: "body", message: "Unknown key." }]),
  );
  await fill(form);
  await form.submit.click();
  await expect(alerts(page)).toHaveText("The server did not accept these details: Unknown key.");
  await expect(form.submit).toBeFocused();
  await expectKept(form);
});

for (const [name, answer, message] of [
  ["403", refuse(403, "FORBIDDEN"), /do not have access to this workspace/],
  ["413", refuse(413, "PAYLOAD_TOO_LARGE"), /Shorten the description/],
  ["501", refuse(501, "NOT_IMPLEMENTED"), /cannot create jobs yet/],
  ["503", refuse(503, "AUTH_UNAVAILABLE"), /could not be checked just now/],
] as const) {
  test(`explains a ${name}, keeps the details and allows another try`, async ({ page }) => {
    const form = await openForm(page, answer, created);
    await fill(form);
    await form.submit.click();
    await expect(alerts(page)).toHaveText(message);
    await expect(page.getByText(UNCONFIRMED)).toBeHidden();
    await expect(page).toHaveURL("/jobs/new");
    await expectKept(form);
    await form.submit.click();
    await expect(page).toHaveURL("/jobs");
    expect(form.sent).toHaveLength(2);
  });
}

for (const [name, answer] of [
  ["a lost connection", (route) => route.abort()],
  ["a 500", refuse(500, "INTERNAL_ERROR")],
  ["a 502 from a proxy", (route) => route.fulfill({ status: 502, body: "<h1>Bad gateway</h1>" })],
  ["a success that cannot be read", (route) => route.fulfill({ status: 201, json: { ok: true } })],
] as [string, Answer][]) {
  test(`does not say that creating failed after ${name}`, async ({ page }) => {
    const form = await openForm(page, answer, refuse(403, "FORBIDDEN"));
    await fill(form);
    await form.submit.click();
    await expect(alerts(page)).toContainText(UNCONFIRMED);
    await expect(alerts(page)).toHaveCount(1);
    await expect(page).toHaveURL("/jobs/new");
    await expectKept(form);

    const list = page.getByRole("link", { name: /Check the list of jobs/ });
    const [tab] = await Promise.all([page.waitForEvent("popup"), list.click()]);
    await expect(tab).toHaveURL("/jobs");
    await tab.close();
    await expectKept(form);

    // Neither an edit nor a later refusal settles what happened to the first request.
    await form.location.fill("Mumbai");
    await expect(page.getByText(UNCONFIRMED)).toBeVisible();
    await form.submit.click();
    await expect(page.getByText(/do not have access to this workspace/)).toBeVisible();
    await expect(page.getByText(UNCONFIRMED)).toBeVisible();
  });
}

test.describe("leaving while the request runs", () => {
  async function leave(page: Page, form: Form) {
    await startCreating(page, form);
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL("/dashboard");
  }

  test("does not pull the user back, and a success drops the details", async ({ page }) => {
    const { answer, release } = hold(created);
    const form = await openForm(page, answer);
    await leave(page, form);
    await answerLate(page, release);
    await expect(page).toHaveURL("/dashboard");
    await page.goBack();
    await expect(page).toHaveURL("/jobs/new");
    await expect(form.title).toHaveValue("");
    await expect(page.getByText(UNCONFIRMED)).toBeHidden();
  });

  test("warns after Back, until a late success empties the form and is confirmed", async ({ page }) => {
    const { answer, release } = hold(created);
    const form = await openForm(page, answer);
    await leave(page, form);
    await page.goBack();
    await expect(page.getByText(UNCONFIRMED)).toBeVisible();
    await expect(page.getByText(/were already sent once, so this job may exist/)).toBeVisible();
    await expectKept(form);
    await answerLate(page, release);
    await expect(page).toHaveURL("/jobs/new");
    await expect(jobCreated(page)).toBeVisible();
    await expect(page.getByText(UNCONFIRMED)).toBeHidden();
    await expect(page.getByText(RESTORED)).toBeHidden();
    for (const name of ["title", "department", "location", "description"] as const) {
      await expect(form[name]).toHaveValue("");
      await expect(form[name]).not.toHaveAttribute("aria-invalid");
    }
    // What is left cannot be sent, and opening the form never sends anything by itself.
    await form.submit.click();
    await expect(form.title).toHaveAccessibleDescription("Enter a job title.");
    expect(form.sent).toHaveLength(1);
  });

  test("a click right after the late success sends nothing", async ({ page }) => {
    const { answer, release } = hold(created);
    const form = await openForm(page, answer);
    await leave(page, form);
    await page.goBack();
    await expectKept(form);
    // Clicks in the first task after the form has been told, before the browser can paint.
    // Only for the answer to the POST: the dashboard's requests can still be running.
    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>("main button[type=submit]");
      const json = Response.prototype.json;
      Response.prototype.json = async function () {
        const body = await json.call(this);
        if (this.status !== 201) return body;
        for (const delay of [0, 0, 1, 5]) setTimeout(() => button?.click(), delay);
        return body;
      };
    });
    await answerLate(page, release);
    await expect(jobCreated(page)).toBeVisible();
    expect(form.sent).toHaveLength(1);
  });

  test("a late success keeps details that were changed, and they are a new job", async ({ page }) => {
    const { answer, release } = hold(created);
    const form = await openForm(page, answer, created);
    await leave(page, form);
    await page.goBack();
    await expectKept(form);
    await form.title.fill("Another job");
    await answerLate(page, release);
    await expect(jobCreated(page)).toBeVisible();
    await expect(page.getByText(UNCONFIRMED)).toBeHidden();
    await expect(form.title).toHaveValue("Another job");
    await expect(form.description).toHaveValue(DETAILS.description);
    await form.submit.click();
    await expect(page).toHaveURL("/jobs");
    expect(form.sent).toEqual([DETAILS, { ...DETAILS, title: "Another job" }]);
    expect(new Set(form.keys).size).toBe(2);
  });

  test("a late success after a dismissed warning also empties the form", async ({ page }) => {
    const { answer, release } = hold(created);
    const form = await openForm(page, answer);
    await leave(page, form);
    await page.goBack();
    await dismissButton(page).click();
    await expectKept(form);
    await answerLate(page, release);
    await expect(jobCreated(page)).toBeVisible();
    await expect(form.title).toHaveValue("");
    expect(form.sent).toHaveLength(1);
  });

  test("tells another user nothing about a late success", async ({ page }) => {
    const { answer, release } = hold(created);
    const form = await openForm(page, answer);
    await startCreating(page, form);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    await signIn(page, outsider);
    await expect(form.title).toHaveValue("");
    // The very same details, typed by someone else.
    await fill(form);
    await answerLate(page, release);
    await expectKept(form);
    await expect(page.getByText(/Job created/)).toHaveCount(0);
    expect(form.sent).toHaveLength(1);
  });

  test("allows a safe retry once the server has refused", async ({ page }) => {
    const { answer, release } = hold(refuse(403, "FORBIDDEN"));
    const form = await openForm(page, answer, created);
    await leave(page, form);
    await answerLate(page, release);
    await page.goBack();
    await expect(page.getByText(RESTORED)).toBeVisible();
    await expect(page.getByText(UNCONFIRMED)).toBeHidden();
    await expectKept(form);
    await form.submit.click();
    await expect(page).toHaveURL("/jobs");
    expect(form.sent).toHaveLength(2);
  });
});

test.describe("when the session ends", () => {
  /** Makes Supabase refuse the next refresh, as it does for a session that was revoked. */
  const revokeSession = (page: Page) =>
    page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.endsWith("-auth-token"));
      if (!key) throw new Error("No session in local storage");
      const session = JSON.parse(localStorage.getItem(key) ?? "{}");
      localStorage.setItem(key, JSON.stringify({ ...session, refresh_token: "revoked" }));
    });
  async function loseSession(page: Page, ...later: Answer[]) {
    const form = await openForm(page, refuse(401, "UNAUTHENTICATED"), ...later);
    await fill(form);
    await revokeSession(page);
    await form.submit.click();
    await expect(page).toHaveURL("/sign-in?next=%2Fjobs%2Fnew&expired=1");
    return form;
  }

  test("gives the details back after signing in, and stores them nowhere", async ({ page }) => {
    const form = await loseSession(page, created);
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    expect(stored).not.toContain(DETAILS.description);
    expect(page.url()).not.toContain("Backend");

    await signIn(page, recruiter);
    await expect(page).toHaveURL("/jobs/new");
    await expect(page.getByText(RESTORED)).toBeVisible();
    await expect(page.getByText(UNCONFIRMED)).toBeHidden();
    await expectKept(form);
    // Nothing is sent again until the user asks for it.
    expect(form.sent).toHaveLength(1);
    await form.submit.click();
    await expect(page).toHaveURL("/jobs");
    expect(form.sent).toEqual([DETAILS, DETAILS]);
  });

  test("does not show the details to another user", async ({ page }) => {
    const form = await loseSession(page);
    await signIn(page, outsider);
    await expect(page).toHaveURL("/jobs/new");
    await expect(form.title).toHaveValue("");
    await expect(form.description).toHaveValue("");
    await expect(page.getByText(RESTORED)).toBeHidden();
  });

  test("keeps the details when it ends before they are sent", async ({ page, context }) => {
    const form = await openForm(page);
    await fill(form);
    await signOutElsewhere(page, context);
    await signIn(page, recruiter);
    await expect(page.getByText(RESTORED)).toBeVisible();
    await expectKept(form);
    expect(form.sent).toEqual([]);
  });

  for (const [name, late] of [
    ["succeeds", created],
    ["is lost", (route) => route.abort()],
  ] as [string, Answer][]) {
    const succeeds = late === created;
    test(`warns when a request was running, which then ${name}`, async ({ page, context }) => {
      const { answer, release } = hold(late);
      const form = await openForm(page, answer);
      await startCreating(page, form);
      await signOutElsewhere(page, context);
      await signIn(page, recruiter);
      await expect(page.getByText(UNCONFIRMED)).toBeVisible();
      await expectKept(form);
      await answerLate(page, release);
      await expect(page).toHaveURL("/jobs/new");
      if (succeeds) {
        await expect(jobCreated(page)).toBeVisible();
        await expect(page.getByText(UNCONFIRMED)).toBeHidden();
        await expect(form.title).toHaveValue("");
      } else {
        await expect(page.getByText(UNCONFIRMED)).toBeVisible();
        await expectKept(form);
      }
      expect(form.sent).toHaveLength(1);
    });
  }

  test("shows an empty form to a user who signs in from another tab", async ({ page, context }) => {
    const form = await openForm(page);
    await fill(form);
    const other = await signOutElsewhere(page, context);
    await expect(other).toHaveURL(/\/sign-in/);
    await signIn(other, outsider);
    await expect(page).toHaveURL("/jobs/new");
    await expect(page.getByText(outsider.email).first()).toBeVisible();
    await expect(form.title).toHaveValue("");
    await expect(form.description).toHaveValue("");
    await expect(page.getByText(RESTORED)).toBeHidden();
  });

  test("shows an empty form in another workspace of the same user", async ({ page, context }) => {
    const form = await openForm(page);
    await fill(form);
    await signOutElsewhere(page, context);
    await useSecondWorkspace(page);
    await signIn(page, recruiter);
    await expect(page.getByText("Second Workspace").first()).toBeVisible();
    await expect(form.title).toHaveValue("");
    await expect(page.getByText(RESTORED)).toBeHidden();
  });

  test("remembers that an earlier request was not confirmed", async ({ page }) => {
    const form = await openForm(
      page,
      (route) => route.abort(),
      refuse(401, "UNAUTHENTICATED"),
    );
    await fill(form);
    await form.submit.click();
    await expect(page.getByText(UNCONFIRMED)).toBeVisible();
    await revokeSession(page);
    await form.submit.click();
    await expect(page).toHaveURL(/\/sign-in/);
    await signIn(page, recruiter);
    await expectKept(form);
    await expect(page.getByText(UNCONFIRMED)).toBeVisible();
  });
});

test.describe("starting over while a job may exist", () => {
  const openJobs = async (page: Page) => {
    await page.getByRole("link", { name: "Jobs", exact: true }).click();
    await expect(page).toHaveURL("/jobs");
  };
  const startOver = async (page: Page) => {
    await page.getByRole("link", { name: "Create Job" }).first().click();
    await expect(page).toHaveURL("/jobs/new");
    await expect(page.getByLabel("Job title")).toBeVisible();
  };
  const cancel = async (page: Page) => {
    await page.getByRole("link", { name: "Cancel" }).click();
    await expect(page).toHaveURL("/jobs");
  };
  /** One warning for each request, oldest first, and no other alert. */
  const expectWarnings = async (page: Page, ...titles: string[]) => {
    await expect(alerts(page)).toContainText(
      titles.map((title) => `for “${title}” before you try again`),
    );
    for (const warning of await alerts(page).all()) {
      await expect(warning).toContainText(UNCONFIRMED);
      await expect(dismissButton(warning)).toBeVisible();
    }
  };
  const expectWarning = (page: Page) => expectWarnings(page, DETAILS.title);
  const expectEmpty = async (page: Page, form: Form) => {
    await expect(form.title).toHaveValue("");
    await expect(form.description).toHaveValue("");
    await expect(page.getByText(RESTORED)).toBeHidden();
  };
  const signOut = async (page: Page) => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fjobs%2Fnew/);
  };

  test("warns every time the form opens, and sends nothing by itself", async ({ page }) => {
    const form = await openForm(page, hold(created).answer);
    await startCreating(page, form);
    await openJobs(page);
    for (const leave of [openJobs, cancel, openJobs]) {
      await startOver(page);
      await expectWarning(page);
      // The details show which job the warning is about.
      await expect(page.getByText(/were already sent once, so this job may exist/)).toBeVisible();
      await expectKept(form);
      await expect(form.submit).toBeEnabled();
      await leave(page);
    }
    await page.waitForTimeout(300);
    expect(form.sent).toHaveLength(1);
  });

  test("warns after an unanswered request was cancelled from the form", async ({ page }) => {
    const form = await openForm(page, (route) => route.abort());
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    await cancel(page);
    await startOver(page);
    await expectWarning(page);
    await expectKept(form);

    // Changed or removed text goes, as always, but not the warning.
    await form.title.fill("Another job");
    await cancel(page);
    await startOver(page);
    await expectWarning(page);
    await expectEmpty(page, form);
    expect(form.sent).toHaveLength(1);
  });

  test("warns after all fields were cleared", async ({ page }) => {
    const form = await openForm(page, (route) => route.abort());
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    for (const name of ["title", "department", "location", "description"] as const) {
      await form[name].fill("");
    }
    await openJobs(page);
    await startOver(page);
    await expectWarning(page);
    await expectEmpty(page, form);
  });

  const OTHER = "Another job";
  async function sendOther(form: Form) {
    await form.title.fill(OTHER);
    await form.submit.click();
  }

  test("still warns about the first job after another one was created", async ({ page }) => {
    const form = await openForm(page, (route) => route.abort(), created);
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    await cancel(page);
    await startOver(page);
    await sendOther(form);
    await expect(page).toHaveURL("/jobs");
    await startOver(page);
    // The created job is done with: neither its text nor its title comes back.
    await expectWarning(page);
    await expectEmpty(page, form);
    expect(form.sent).toEqual([DETAILS, { ...DETAILS, title: OTHER }]);
  });

  test("still warns about the first job after another one was refused", async ({ page }) => {
    const form = await openForm(page, (route) => route.abort(), refuse(403, "FORBIDDEN"));
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    await sendOther(form);
    await expect(alerts(page)).toHaveCount(2);
    await expect(alerts(page).first()).toContainText(`for “${DETAILS.title}” before you try again`);
    await expect(alerts(page).last()).toContainText("do not have access");
    await openJobs(page);
    await startOver(page);
    await expectWarning(page);
    await expectEmpty(page, form);
    expect(form.sent).toHaveLength(2);
  });

  for (const [name, late] of [
    ["created", created],
    ["refused", refuse(403, "FORBIDDEN")],
  ] as [string, Answer][]) {
    test(`stops warning about the first job only, once it was ${name}`, async ({ page }) => {
      const { answer, release } = hold(late);
      const form = await openForm(page, answer, (route) => route.abort());
      await startCreating(page, form);
      await openJobs(page);
      await startOver(page);
      await sendOther(form);
      await expectWarnings(page, DETAILS.title, OTHER);
      await openJobs(page);
      await answerLate(page, release);
      await startOver(page);
      await expectWarnings(page, OTHER);
      await expect(form.title).toHaveValue(OTHER);
      expect(form.sent).toHaveLength(2);
    });
  }

  test("stops warning when the first job is confirmed after another one", async ({ page }) => {
    const { answer, release } = hold(created);
    const form = await openForm(page, answer, created);
    await startCreating(page, form);
    await openJobs(page);
    await startOver(page);
    await sendOther(form);
    await expect(page).toHaveURL("/jobs");
    await startOver(page);
    await expectWarning(page);
    await openJobs(page);
    await answerLate(page, release);
    await startOver(page);
    await expectEmpty(page, form);
    await expect(alerts(page)).toHaveCount(0);
    expect(form.sent).toHaveLength(2);
  });

  for (const [name, late] of [
    ["created the job", created],
    ["refused it", refuse(403, "FORBIDDEN")],
  ] as [string, Answer][]) {
    test(`opens an empty form once the server has ${name}`, async ({ page }) => {
      const { answer, release } = hold(late);
      const form = await openForm(page, answer);
      await startCreating(page, form);
      await openJobs(page);
      await answerLate(page, release);
      await expect(page).toHaveURL("/jobs");
      await startOver(page);
      await expectEmpty(page, form);
      await expect(alerts(page)).toHaveCount(0);
    });
  }

  test("warns the same user only, also after someone else used the form", async ({ page }) => {
    const form = await openForm(page, hold(created).answer);
    await startCreating(page, form);
    await signOut(page);
    await signIn(page, outsider);
    await expectEmpty(page, form);
    for (let visit = 0; visit < 2; visit++) {
      await expect(alerts(page)).toHaveCount(0);
      await expect(page.getByText(DETAILS.title)).toHaveCount(0);
      await cancel(page);
      await startOver(page);
    }
    await signOut(page);
    await signIn(page, recruiter);
    await expectWarning(page);
    // The other user's form replaced the text, so only the title is left.
    await expectEmpty(page, form);
    expect(form.sent).toHaveLength(1);
  });

  test("warns in the same workspace only", async ({ page }) => {
    const form = await openForm(page, hold(created).answer);
    await startCreating(page, form);
    await signOut(page);
    await useSecondWorkspace(page);
    await signIn(page, recruiter);
    await expect(page.getByText("Second Workspace").first()).toBeVisible();
    await expectEmpty(page, form);
    await expect(alerts(page)).toHaveCount(0);
    await cancel(page);
    await startOver(page);
    await expect(alerts(page)).toHaveCount(0);

    await signOut(page);
    await page.unroute(ME);
    await signIn(page, recruiter);
    await expect(page.getByText("Northwind Demo Workspace").first()).toBeVisible();
    await expectWarning(page);
  });

  const lost: Answer = (route) => route.abort();
  const NOT_CONFIRMED = "This does not confirm that the job was created.";

  test("dismisses a warning for good, without sending or confirming anything", async ({ page }) => {
    const form = await openForm(page, lost);
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    await expect(dismissButton(page)).toHaveAccessibleDescription(
      /for “Backend Engineer” before you try again/,
    );
    // A click removes the button before it could submit, which would hide a wrong type.
    await expect(dismissButton(page)).toHaveAttribute("type", "button");
    await dismissButton(page).click();
    await expect(alerts(page)).toHaveCount(0);
    await expect(page.getByText(NOT_CONFIRMED)).toBeFocused();
    await expect(page).toHaveURL("/jobs/new");
    await expectKept(form);

    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL("/dashboard");
    await page.goBack();
    await expect(page.getByText(RESTORED)).toBeVisible();
    await expect(page.getByText(/this job may exist/)).toBeHidden();
    await expect(alerts(page)).toHaveCount(0);
    await cancel(page);
    await startOver(page);
    await expectEmpty(page, form);
    await expect(alerts(page)).toHaveCount(0);
    expect(form.sent).toHaveLength(1);
  });

  test("dismisses the warning about one job only, also when another is settled", async ({ page }) => {
    const form = await openForm(page, lost, lost, refuse(403, "FORBIDDEN"), created);
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    await sendOther(form);
    await expectWarnings(page, DETAILS.title, OTHER);
    await dismissButton(alerts(page).first()).click();
    await expectWarnings(page, OTHER);

    await form.title.fill("Third job");
    await form.submit.click();
    await expect(page.getByText(/do not have access/)).toBeVisible();
    await expect(page.getByText(UNCONFIRMED)).toHaveCount(1);
    await expect(alerts(page).first()).toContainText(OTHER);
    await form.submit.click();
    await expect(page).toHaveURL("/jobs");
    await startOver(page);
    await expectWarnings(page, OTHER);
    expect(form.sent).toHaveLength(4);
  });

  test("dismisses requests with the same title one by one", async ({ page }) => {
    const form = await openForm(page, lost, lost, lost);
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    await form.submit.click();
    await expectWarnings(page, DETAILS.title, DETAILS.title);
    await dismissButton(alerts(page).last()).click();
    await expectWarning(page);
    await dismissButton(page).click();
    await expect(alerts(page)).toHaveCount(0);
    expect(form.sent).toHaveLength(2);

    // Trying again is the user's choice, and gets a warning of its own.
    await form.submit.click();
    await expectWarning(page);
    await expect(page.getByText(NOT_CONFIRMED)).toHaveCount(0);
    expect(form.sent).toHaveLength(3);
  });

  for (const [name, late] of [
    ["success", created],
    ["refusal", refuse(403, "FORBIDDEN")],
  ] as [string, Answer][]) {
    test(`a late ${name} does not bring a dismissed warning back`, async ({ page }) => {
      const { answer, release } = hold(late);
      const form = await openForm(page, answer, lost);
      await startCreating(page, form);
      await openJobs(page);
      await startOver(page);
      await expectWarning(page);
      await expect(page.getByText(/this job may exist/)).toBeVisible();
      await sendOther(form);
      await expectWarnings(page, DETAILS.title, OTHER);
      await dismissButton(alerts(page).first()).click();
      await expectWarnings(page, OTHER);
      await answerLate(page, release);
      await expect(page).toHaveURL("/jobs/new");
      await expectWarnings(page, OTHER);
      await openJobs(page);
      await startOver(page);
      await expectWarnings(page, OTHER);
      await expect(form.title).toHaveValue(OTHER);
      expect(form.sent).toHaveLength(2);
    });
  }

  test("dismissing also updates the note about restored details", async ({ page }) => {
    const form = await openForm(page, hold(created).answer);
    await startCreating(page, form);
    await openJobs(page);
    await startOver(page);
    await expect(page.getByText(/this job may exist/)).toBeVisible();
    await dismissButton(page).click();
    await expect(page.getByText(/this job may exist/)).toBeHidden();
    await expect(page.getByText(RESTORED)).toBeVisible();
    await expectKept(form);
  });

  test("a held key or a double click dismisses one warning and sends nothing", async ({ page }) => {
    // Tall enough not to scroll, so that the next warning moves under the pointer.
    await page.setViewportSize({ width: 1280, height: 1600 });
    const form = await openForm(page, lost, lost, lost, created);
    await fill(form);
    for (const count of [1, 2, 3]) {
      await form.submit.click();
      await expect(alerts(page)).toHaveCount(count);
    }
    await dismissButton(alerts(page).first()).focus();
    // Without `up` in between, each `down` is a repeat.
    for (let press = 0; press < 4; press++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(page.getByText(NOT_CONFIRMED)).toBeFocused();
    await expect(alerts(page)).toHaveCount(2);

    // Whatever moves under the pointer must not take the second click.
    for (const left of [1, 0]) {
      const box = await dismissButton(alerts(page).first()).boundingBox();
      if (!box) throw new Error("The button is not on the page");
      await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2, { delay: 40 });
      await page.waitForTimeout(300);
      await expect(alerts(page)).toHaveCount(left);
    }
    // A long message from the server can put this button there.
    await form.submit.dispatchEvent("click", { detail: 2 });
    await page.waitForTimeout(300);
    await expect(page).toHaveURL("/jobs/new");
    expect(form.sent).toHaveLength(3);
    // A click of its own still works.
    await form.submit.click();
    await expect(page).toHaveURL("/jobs");
    expect(form.sent).toHaveLength(4);
  });

  test("a dismissal counts for one user in one workspace", async ({ page }) => {
    const form = await openForm(page, lost, lost);
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    await signOut(page);
    await useSecondWorkspace(page);
    await signIn(page, recruiter);
    await expect(page.getByText("Second Workspace").first()).toBeVisible();
    await expect(alerts(page)).toHaveCount(0);
    await fill(form);
    await form.submit.click();
    await expectWarning(page);
    await dismissButton(page).click();
    await expect(alerts(page)).toHaveCount(0);

    await signOut(page);
    await page.unroute(ME);
    await signIn(page, recruiter);
    await expect(page.getByText("Northwind Demo Workspace").first()).toBeVisible();
    await expectWarning(page);
    await dismissButton(page).click();
    await signOut(page);
    await signIn(page, recruiter);
    await expect(form.title).toBeVisible();
    await expect(alerts(page)).toHaveCount(0);
    expect(form.sent).toHaveLength(2);
  });

  test("the warning fits a phone screen and its button is easy to tap", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    const form = await openForm(page, lost);
    await fill(form);
    await form.title.fill("W".repeat(200));
    await form.submit.click();
    await expect(alerts(page)).toHaveCount(1);
    const [warning, button] = await Promise.all([
      alerts(page).boundingBox(),
      dismissButton(page).boundingBox(),
    ]);
    if (!warning || !button) throw new Error("The warning is not on the page");
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(button.x).toBeGreaterThanOrEqual(warning.x);
    expect(button.x + button.width).toBeLessThanOrEqual(warning.x + warning.width);
    // The label wraps and is not cut off.
    const sizes = await dismissButton(page).evaluate((element) => [
      element.scrollWidth - element.clientWidth,
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ]);
    expect(sizes).toEqual([0, 0]);
  });
});

test("a new form is empty after the last one was left", async ({ page }) => {
  const form = await openForm(page);
  await fill(form);
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await expect(page).toHaveURL("/jobs");
  await page.getByRole("link", { name: "Create Job" }).first().click();
  await expect(page).toHaveURL("/jobs/new");
  await expect(form.title).toHaveValue("");
  await expect(page.getByText(RESTORED)).toBeHidden();
});

test("fits a phone screen, even with errors and long names", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const form = await openForm(page);
  await form.file.setInputFiles(txt("x", `${"W".repeat(150)}.pdf`, "application/pdf"));
  await expect(page.getByText(/Choose a plain text/)).toBeVisible();
  await form.description.fill("W".repeat(3_000));
  await form.submit.click();
  await expect(page.getByText("Enter a job title.")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  const [cancel, submit] = await Promise.all([
    page.getByRole("link", { name: "Cancel" }).boundingBox(),
    form.submit.boundingBox(),
  ]);
  expect(cancel?.height).toBeGreaterThanOrEqual(44);
  expect(submit?.height).toBeGreaterThanOrEqual(44);
});
