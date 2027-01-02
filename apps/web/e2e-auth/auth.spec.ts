import { expect, test, type Page } from "@playwright/test";
import { newcomer, recruiter, signIn } from "./sign-in";

/** Replaces parts of the session Supabase keeps in local storage. */
const editSession = (page: Page, change: Record<string, unknown>) =>
  page.evaluate((values) => {
    const key = Object.keys(localStorage).find((name) => name.endsWith("-auth-token"));
    if (!key) throw new Error("No session in local storage");
    const session = JSON.parse(localStorage.getItem(key) ?? "{}");
    localStorage.setItem(key, JSON.stringify({ ...session, ...values }));
  }, change);

test("a protected page asks for sign-in, returns afterwards and survives a reload", async ({ page }) => {
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount$/);
  await signIn(page, recruiter);
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByText(recruiter.email)).toBeVisible();
  await expect(page.getByText("Northwind Demo Workspace")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Northwind Demo Workspace")).toBeVisible();
});

test("the root page sends a signed-out visitor to sign-in, then to the dashboard", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in?next=%2F");
  await expect(page.getByText("Your session has ended")).toBeHidden();
  await signIn(page, recruiter);
  await expect(page).toHaveURL("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
});

test("the root page waits for the session, then opens the dashboard", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await expect(page).toHaveURL("/dashboard");

  const visited: string[] = [];
  page.on("framenavigated", (frame) => visited.push(new URL(frame.url()).pathname));
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/v1/me", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/");
  await expect(page.getByText("Checking your session…")).toBeVisible();
  await expect(page).toHaveURL("/");
  release();
  await expect(page).toHaveURL("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  // Next.js can report the same address twice while a page loads.
  expect([...new Set(visited)]).toEqual(["/", "/dashboard"]);
});

test("the root page explains a missing workspace instead of redirecting", async ({ page }) => {
  await page.goto("/");
  await signIn(page, newcomer);
  await expect(page).toHaveURL("/");
  await expect(page.getByText("do not have access to a workspace yet")).toBeVisible();
});

test("signing in without a return path opens the dashboard", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page).toHaveTitle("Sign in | HireFlow AI");
  await signIn(page, recruiter);
  await expect(page).toHaveURL("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
});

test("signing out ends the session", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByText("Your session has ended")).toBeHidden();
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in/);
});

test("a wrong password is explained and does not appear in the address bar", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, { ...recruiter, password: "wrong-password" });
  await expect(page.getByText("The email or password is not correct.")).toBeVisible();
  expect(page.url()).not.toContain("wrong-password");
});

test("someone without a workspace is told what to do", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, newcomer);
  await expect(page.getByText("do not have access to a workspace yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});

test("a token the API refuses is renewed without interrupting the user", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await expect(page.getByText("Northwind Demo Workspace")).toBeVisible();
  await editSession(page, { access_token: "stale.token.value" });
  const refreshed = page.waitForResponse((res) => res.url().includes("grant_type=refresh_token"));
  await page.reload();
  expect((await refreshed).ok()).toBe(true);
  await expect(page.getByText("Northwind Demo Workspace")).toBeVisible();
});

test("a session that cannot be renewed returns to sign-in with a reason", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await expect(page.getByText("Northwind Demo Workspace")).toBeVisible();
  await editSession(page, { access_token: "stale.token.value", refresh_token: "revoked" });
  await page.reload();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByText("Your session has ended. Sign in again to continue.")).toBeVisible();
});

test("an API outage offers a retry and keeps the session", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, recruiter);
  await expect(page.getByText("Northwind Demo Workspace")).toBeVisible();
  await page.route("**/api/v1/me", (route) => route.abort());
  await page.reload();
  await expect(page.getByText("Could not reach the HireFlow API")).toBeVisible();
  await page.unroute("**/api/v1/me");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Northwind Demo Workspace")).toBeVisible();
});

test("a crafted link cannot redirect to another site", async ({ page }) => {
  await page.goto("/sign-in?next=/.//evil.example");
  await signIn(page, recruiter);
  await expect(page).toHaveURL("http://localhost:3100/dashboard");
});
