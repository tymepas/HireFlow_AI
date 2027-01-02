import { expect, test } from "@playwright/test";
import { outsider, recruiter, signIn } from "./sign-in";

const phone = { width: 360, height: 740 };

for (const path of ["/dashboard", "/jobs", "/candidates", "/interviews", "/reports"]) {
  test(`${path} is hidden until sign-in, then opens`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent(path)}`);
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
    await signIn(page, recruiter);
    await expect(page).toHaveURL(path);
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  });
}

test("the sidebar shows the signed-in user and their own workspace", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, outsider);
  const sidebar = page.getByRole("complementary");
  await expect(sidebar.getByText("Other", { exact: true })).toBeVisible();
  await expect(sidebar.getByText(outsider.email)).toBeVisible();
  await expect(page.getByText("Northwind Demo Workspace")).toBeHidden();
  await expect(page.getByText("Sample data")).toBeHidden();
});

test("the sidebar opens every section and marks the current one", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Jobs", "Candidates", "Interviews", "Reports and audit", "Dashboard"]) {
    await nav.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(nav.locator('[aria-current="page"]')).toHaveText(name);
  }
});

test("the dashboard reaches the API", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await expect(page.getByRole("link", { name: "HireFlow", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByText("API connected")).toBeVisible();
});

test("the dashboard explains when the API health check fails and can recover", async ({ page }) => {
  await page.route("**/api/v1/health", (route) => route.abort());
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await expect(page.getByText("API not reachable")).toBeVisible();
  await page.unroute("**/api/v1/health");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText("API connected")).toBeVisible();
});

test("the phone menu opens, navigates and closes", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await menu.getByRole("link", { name: "Jobs" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Jobs" })).toBeVisible();
  await expect(menu).toBeHidden();

  await page.getByRole("button", { name: "Open menu" }).click();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test("signing out from the phone menu leaves a usable sign-in page", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(menu.getByText(recruiter.email)).toBeVisible();
  await menu.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  await signIn(page, recruiter);
  await expect(page).toHaveURL("/dashboard");
});
