import type { ReactNode } from "react";

/** The readable width for pages inside the application shell, which already checks the session. */
export const RequireWorkspace = ({ children }: { children: ReactNode }) => (
  <div className="w-full max-w-5xl space-y-6">{children}</div>
);
