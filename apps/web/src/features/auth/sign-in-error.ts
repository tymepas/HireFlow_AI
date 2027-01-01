/** Plain-language messages for the sign-in failures a person can act on. */
export function signInErrorMessage(error: { code?: string; status?: number; name?: string }): string {
  // Deliberately the same for an unknown email and a wrong password.
  if (error.code === "invalid_credentials") return "The email or password is not correct.";
  if (error.code === "email_not_confirmed") {
    return "This email address is not confirmed yet. Check your inbox for the confirmation email.";
  }
  if (error.code === "user_banned") return "This account is disabled. Contact your administrator.";
  if (error.status === 429) return "Too many attempts. Wait a minute, then try again.";
  if (error.name === "AuthRetryableFetchError" || error.status === 0) {
    return "Could not reach the sign-in service. Check your connection and try again.";
  }
  return "Could not sign in. Try again.";
}

/**
 * Where to go after signing in. Accepts only a path on this site, so a crafted
 * link cannot send someone to another website.
 */
export function safeReturnPath(next: string | undefined, fallback: string): string {
  const origin = "http://internal.invalid";
  if (!next?.startsWith("/") || !URL.canParse(next, origin)) return fallback;
  const url = new URL(next, origin);
  // "/.//site" resolves to the path "//site", which a browser reads as another host.
  if (url.origin !== origin || url.pathname.startsWith("//")) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
