import { expect, test } from "@playwright/test";

// Nobody is signed in here. The signed-in screens are tested in e2e-auth.

test("the landing page loads and reaches the API", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("API connected")).toBeVisible();
  await expect(page.getByText("AI mode: mock")).toBeVisible();
});

test("the page explains when the API is unreachable and can recover", async ({ page }) => {
  await page.route("**/api/v1/health", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByText("API not reachable")).toBeVisible();
  await page.unroute("**/api/v1/health");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText("API connected")).toBeVisible();
});

test("the page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test("recruiter pages stay hidden without a session", async ({ page }) => {
  for (const path of ["/dashboard", "/jobs", "/candidates", "/interviews", "/reports"]) {
    await page.goto(path);
    // Builds without Supabase settings show a notice instead of the sign-in form.
    await expect(
      page.getByText("Sign-in is not set up").or(page.getByLabel("Password")),
    ).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  }
});
