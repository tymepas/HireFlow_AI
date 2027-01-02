import { Buffer } from "node:buffer";
import { expect, test, type Page } from "@playwright/test";
import { evaluationCases } from "../../api/evaluation/cases";
import { buildDocx, buildPdf } from "../../api/test/support/documents";

// This account exists only in apps/api/test/support/users.ts.
const recruiter = { email: "recruiter@example.com", password: "test-recruiter-password" };
const linesOf = (name: string) =>
  (evaluationCases.find((item) => item.name === name)?.pages ?? []).map((page) => page.split("\n"));
const file = (name: string, content: Uint8Array) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: Buffer.from(content),
});

async function openCandidates(page: Page) {
  await page.goto("/sign-in?next=/candidates");
  await page.getByLabel("Email").fill(recruiter.email);
  await page.getByLabel("Password").fill(recruiter.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Candidates" })).toBeVisible();
}
const item = (page: Page, requirement: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: requirement }) });

test("from uploaded resumes to approved evidence with history", async ({ page }) => {
  await openCandidates(page);
  await page.getByLabel(/Choose resumes/).setInputFiles([
    file("bruno.pdf", buildPdf(linesOf("Bruno Sample"))),
    file("chitra.docx", buildDocx(linesOf("Chitra Placeholder").flat())),
    file("scan.pdf", buildPdf([[]])),
  ]);
  await expect(page.getByText("Ready: Bruno Sample")).toBeVisible();
  await expect(page.getByText("Ready: Chitra Placeholder")).toBeVisible();
  await expect(page.getByText(/looks like a scan/)).toBeVisible();

  await page.getByRole("link", { name: "Bruno Sample" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bruno Sample" })).toBeVisible();
  await expect(page.getByText("Ledger Toolkit", { exact: true })).toBeVisible();
  await expect(page.getByText(/Demo mode/)).toBeVisible();

  await page.getByRole("button", { name: "Find evidence" }).click();
  await expect(page.getByText("5 suggestions are waiting for your review.")).toBeVisible();

  // Nothing is approved yet: the ledger still says missing, next to the suggestion.
  const kubernetes = item(page, "Kubernetes operations");
  await expect(kubernetes.getByText("No evidence has been approved")).toBeVisible();
  await expect(kubernetes.getByText("Operated payment services on Kubernetes")).toBeVisible();
  await expect(kubernetes.getByText("Resume, page 2, Experience")).toBeVisible();
  // Each card has its own name, so a screen reader can tell them apart.
  await expect(
    page.getByRole("region", { name: "Suggested change for Kubernetes operations", exact: true }),
  ).toHaveCount(1);

  await kubernetes.getByLabel(/Reason for your decision/).fill("Matches the resume");
  await kubernetes.getByRole("button", { name: "Approve" }).click();
  await expect(kubernetes.getByRole("heading", { name: "Suggested change" })).toBeHidden();
  await expect(kubernetes.getByText("Supported", { exact: true })).toBeVisible();

  await kubernetes.getByText("History").click();
  await expect(kubernetes.getByText(/Version 2, .*approved by you/)).toBeVisible();
  await expect(kubernetes.getByText(/Version 1, /)).toBeVisible();

  const mentoring = item(page, "Mentoring or leadership");
  await mentoring.getByRole("button", { name: "Reject" }).click();
  await expect(mentoring.getByRole("heading", { name: "Suggested change" })).toBeHidden();
  await expect(mentoring.getByText("No evidence has been approved")).toBeVisible();

  await page.reload();
  await expect(kubernetes.getByText("Supported", { exact: true })).toBeVisible();
});

test("conflicting sources are shown together", async ({ page }) => {
  await openCandidates(page);
  await page.getByLabel(/Choose resumes/).setInputFiles([
    file("asha.txt", new TextEncoder().encode(linesOf("Asha Example").flat().join("\n"))),
  ]);
  await expect(page.getByText("Ready: Asha Example")).toBeVisible();
  // Not the seeded candidate with the same name, whose ID starts like this.
  const uploaded = page.locator('a:not([href*="/00000004-"])');
  await page.getByRole("link", { name: "Asha Example" }).and(uploaded).click();
  await page.getByRole("button", { name: "Find evidence" }).click();
  const experience = item(page, "Five years of backend experience");
  await expect(experience.getByText("Sources disagree.")).toBeVisible();
  await expect(experience.getByText("2 source passages")).toBeVisible();
  await expect(item(page, "Kubernetes operations").getByText("Missing")).toBeVisible();
});

test("a failed reading can be tried again, and someone else's review is explained", async ({
  page,
}) => {
  await openCandidates(page);
  await page.route("**/process", (route) =>
    route.fulfill({
      status: 503,
      headers: { "access-control-allow-origin": "http://localhost:3100" },
      json: { error: { code: "AI_UNAVAILABLE", message: "The AI service is unavailable.", requestId: "r" } },
    }),
  );
  await page.getByLabel(/Choose resumes/).setInputFiles([
    file("devan.pdf", buildPdf(linesOf("Devan Mockford"))),
  ]);
  await expect(page.getByText(/Uploaded, but not read yet/)).toBeVisible();
  await page.unroute("**/process");
  const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "devan" }) });
  await row.getByRole("button", { name: "Read resume" }).click();
  await page.getByRole("link", { name: "Devan Mockford" }).click();
  await page.getByRole("button", { name: "Find evidence" }).click();
  await expect(page.getByText(/2 suggestions are waiting/)).toBeVisible();

  await page.route("**/approve", (route) =>
    route.fulfill({
      status: 409,
      headers: { "access-control-allow-origin": "http://localhost:3100" },
      json: {
        error: {
          code: "PROPOSAL_ALREADY_REVIEWED",
          message: "This proposal has already been reviewed",
          requestId: "r",
        },
      },
    }),
  );
  await page.getByRole("button", { name: "Approve" }).first().click();
  await expect(page.getByText("This proposal has already been reviewed")).toBeVisible();
});

test("the candidate page fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openCandidates(page);
  await page.getByRole("link", { name: "Asha Example" }).last().click();
  await expect(page.getByRole("heading", { name: "Evidence ledger" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
