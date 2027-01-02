import type { Page } from "@playwright/test";

// These accounts exist only in apps/api/test/support/users.ts.
export const recruiter = { email: "recruiter@example.com", password: "test-recruiter-password" };
export const outsider = { email: "outsider@example.com", password: "test-outsider-password" };
export const newcomer = { email: "newcomer@example.com", password: "test-newcomer-password" };

/** Fills in the sign-in form on the current page. */
export async function signIn(page: Page, user: { email: string; password: string }) {
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
