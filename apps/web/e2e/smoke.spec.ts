import { expect, test } from "@playwright/test";

// Nobody is signed in here. The signed-in screens are tested in e2e-auth.

test("the root page has no public content", async ({ page }) => {
  await page.goto("/");
  // Builds without Supabase settings show a notice instead of the sign-in form.
  await expect(
    page.getByText("Sign-in is not set up").or(page.getByLabel("Password")),
  ).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
});

test("the sign-in page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/sign-in");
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
