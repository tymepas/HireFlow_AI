import type { Metadata } from "next";
import { safeReturnPath, SignInForm } from "@/features/auth";

export const metadata: Metadata = { title: "Sign in" };

/** Used when the link to this page does not ask for a valid return path. */
const AFTER_SIGN_IN = "/dashboard";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { next, expired } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-5 py-10">
      <div className="space-y-1">
        <p className="text-sm font-medium text-accent-foreground">HireFlow AI</p>
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
      </div>
      <SignInForm
        returnPath={safeReturnPath(typeof next === "string" ? next : undefined, AFTER_SIGN_IN)}
        expired={expired === "1"}
      />
      <p className="text-sm text-muted-foreground">
        Accounts are created by your administrator.
      </p>
    </main>
  );
}
