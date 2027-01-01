import { describe, expect, it } from "vitest";
import { safeReturnPath, signInErrorMessage } from "@/features/auth/sign-in-error";
import { assertNoSecretsInPublicEnv } from "@/lib/public-env";

describe("safeReturnPath", () => {
  it.each([
    ["/candidates?tab=open#top", "/candidates?tab=open#top"],
    [undefined, "/home"],
    ["https://evil.example", "/home"],
    ["//evil.example/path", "/home"],
    ["/\\evil.example", "/home"],
    ["/\t/evil.example", "/home"],
    ["/.//evil.example", "/home"],
    ["javascript:alert(1)", "/home"],
  ])("%s becomes %s", (next, expected) => {
    expect(safeReturnPath(next, "/home")).toBe(expected);
  });
});

describe("signInErrorMessage", () => {
  it.each([
    [{ code: "invalid_credentials", status: 400 }, /email or password is not correct/],
    [{ code: "email_not_confirmed", status: 400 }, /not confirmed/],
    [{ code: "user_banned", status: 403 }, /disabled/],
    [{ code: "over_request_rate_limit", status: 429 }, /Too many attempts/],
    [{ name: "AuthRetryableFetchError", status: 0 }, /Could not reach/],
    [{ code: "something_new", status: 500 }, /Could not sign in/],
  ])("explains %j", (error, message) => {
    expect(signInErrorMessage(error)).toMatch(message);
  });
});

describe("assertNoSecretsInPublicEnv", () => {
  const legacy = (role: string) =>
    `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
  const check = (NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: string) => () =>
    assertNoSecretsInPublicEnv({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY });

  it("refuses secret keys without repeating them", () => {
    expect(check("sb_secret_example")).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
    expect(check("sb_secret_example")).not.toThrow(/sb_secret_example/);
    expect(check(legacy("service_role"))).toThrow(/secret key/);
  });

  it("accepts publishable keys", () => {
    expect(check("sb_publishable_example")).not.toThrow();
    expect(check(legacy("anon"))).not.toThrow();
  });
});
