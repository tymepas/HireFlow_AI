"use client";

import type { ReactNode } from "react";
import { RequireAuth } from "@/features/auth";
import { AppShell } from "./app-shell";

/** The app shell for a signed-in member of a workspace. Everyone else sees RequireAuth's notices. */
export function ProtectedAppShell({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      {({ user, workspace }) => (
        <AppShell workspaceName={workspace.name} userEmail={user.email}>
          {children}
        </AppShell>
      )}
    </RequireAuth>
  );
}
