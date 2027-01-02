"use client";

import type { ReactNode } from "react";
import { RequireAuth } from "./require-auth";

/**
 * RequireAuth for server-rendered pages, which cannot pass it a function. The
 * wrapper gives pages a readable width until the application shell provides one.
 */
export const RequireWorkspace = ({ children }: { children: ReactNode }) => (
  <RequireAuth>
    {() => <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:px-6">{children}</div>}
  </RequireAuth>
);
