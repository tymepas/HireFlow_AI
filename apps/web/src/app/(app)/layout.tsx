import type { ReactNode } from "react";
import { ProtectedAppShell } from "@/components/shell/protected-app-shell";

/** Every signed-in recruiter page. Pages added to this group are protected too. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <ProtectedAppShell>{children}</ProtectedAppShell>;
}
