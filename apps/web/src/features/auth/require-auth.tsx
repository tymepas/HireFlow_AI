"use client";

import type { AuthUser, Workspace } from "@hireflow/shared";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useAuth } from "./auth-provider";
import { SignOutButton } from "./sign-out-button";

/**
 * Shows its children only to a signed-in member of a workspace:
 *
 *   <RequireAuth>{({ user, workspace }) => <Dashboard workspace={workspace} />}</RequireAuth>
 *
 * This decides what to display. The API decides what is allowed.
 */
export function RequireAuth({
  children,
}: {
  children: (session: { user: AuthUser; workspace: Workspace }) => ReactNode;
}) {
  const { state, retry } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const signedOut = state.status === "signed_out";
  const expired = signedOut && state.expired;

  useEffect(() => {
    if (!signedOut) return;
    const query = new URLSearchParams({ next: pathname, ...(expired ? { expired: "1" } : {}) });
    router.replace(`/sign-in?${query}`);
  }, [signedOut, expired, pathname, router]);

  if (state.status === "signed_in" && state.workspace) {
    return children({ user: state.user, workspace: state.workspace });
  }

  return (
    <div className="mx-auto max-w-md space-y-4 px-5 py-16 text-sm" role="status">
      {(state.status === "loading" || signedOut) && (
        <p className="text-muted-foreground">Checking your session…</p>
      )}
      {state.status === "not_configured" && (
        <p>Sign-in is not set up for this site. Developers: see docs/supabase-setup.md.</p>
      )}
      {state.status === "error" && (
        <>
          <p>{state.message}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={retry}>
              Try again
            </Button>
            <SignOutButton />
          </div>
        </>
      )}
      {state.status === "signed_in" && (
        <>
          <p>
            You are signed in as {state.user.email ?? "a user without an email address"}, but you do
            not have access to a workspace yet. Ask your administrator to add you.
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={retry}>
              Check again
            </Button>
            <SignOutButton />
          </div>
        </>
      )}
    </div>
  );
}
