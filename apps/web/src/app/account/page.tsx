"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { RequireAuth, SignOutButton } from "@/features/auth";

/** A minimal signed-in page, and an example of RequireAuth for other screens. */
export default function AccountPage() {
  return (
    <RequireAuth>
      {({ user, workspace }) => (
        <main className="mx-auto max-w-md space-y-6 px-5 py-16">
          <h1 className="text-2xl font-semibold tracking-tight">Your account</h1>
          <dl className="divide-y rounded-lg border bg-card text-sm">
            <div className="grid gap-1 px-4 py-3 sm:grid-cols-[7rem_1fr]">
              <dt className="font-medium">Email</dt>
              <dd className="break-words text-muted-foreground">{user.email ?? "Not set"}</dd>
            </div>
            <div className="grid gap-1 px-4 py-3 sm:grid-cols-[7rem_1fr]">
              <dt className="font-medium">Workspace</dt>
              <dd className="text-muted-foreground">{workspace.name}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-start gap-2">
            <Button asChild size="sm">
              <Link href="/candidates">Open candidates</Link>
            </Button>
            <SignOutButton />
          </div>
        </main>
      )}
    </RequireAuth>
  );
}
