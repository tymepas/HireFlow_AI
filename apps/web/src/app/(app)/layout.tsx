import { workspaceFixture } from "@hireflow/shared/fixtures";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";

/** Every signed-in recruiter page. Sign-in will live outside this group. */
export default function AppLayout({ children }: { children: ReactNode }) {
  // Replace with the signed-in recruiter's workspace once sign-in exists.
  return <AppShell workspaceName={workspaceFixture.name}>{children}</AppShell>;
}
