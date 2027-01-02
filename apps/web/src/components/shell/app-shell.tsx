import type { ReactNode } from "react";
import { SectionLink } from "@/components/section-link";
import { Brand } from "./brand";
import { MobileNav } from "./mobile-nav";
import { SidebarContent } from "./sidebar-content";

interface AppShellProps {
  workspaceName: string;
  userEmail: string | null;
  children: ReactNode;
}

/** The recruiter app's frame: a sidebar from lg up, a top bar with a menu below it. */
export function AppShell({ workspaceName, userEmail, children }: AppShellProps) {
  return (
    <div className="min-h-dvh lg:flex">
      <SectionLink
        targetId="main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </SectionLink>
      <aside className="sticky top-0 hidden h-dvh w-58 shrink-0 overflow-y-auto border-r bg-card lg:block">
        <SidebarContent workspaceName={workspaceName} userEmail={userEmail} />
      </aside>
      <header className="sticky top-0 z-30 flex h-15 items-center justify-between border-b bg-card px-1 sm:px-3 lg:hidden">
        <Brand />
        <MobileNav workspaceName={workspaceName} userEmail={userEmail} />
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="flex min-w-0 flex-1 flex-col gap-6 px-4 pt-6 pb-12 outline-none sm:px-6 lg:px-10 lg:pt-8"
      >
        {children}
      </main>
    </div>
  );
}
