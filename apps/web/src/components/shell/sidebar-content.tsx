"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignOutButton } from "@/features/auth";
import { cn } from "@/lib/utils";
import { Brand } from "./brand";
import { isActivePath, NAV_ITEMS } from "./nav-items";

interface SidebarContentProps {
  workspaceName: string;
  /** Null when the account has no email address. */
  userEmail: string | null;
  /** Lets the mobile menu close itself when a link is used. */
  onNavigate?: () => void;
}

/** Shared by the desktop sidebar and the mobile menu. */
export function SidebarContent({ workspaceName, userEmail, onNavigate }: SidebarContentProps) {
  const pathname = usePathname();

  return (
    <div className="flex flex-col gap-5 px-4 py-4">
      <Brand onNavigate={onNavigate} />
      <nav aria-label="Main">
        <ul className="flex flex-col gap-1">
          {NAV_ITEMS.map(({ label, href, icon: Icon }) => {
            const active = isActivePath(href, pathname);
            return (
              <li key={href}>
                <Link
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "bg-accent text-accent-foreground"
                      : "text-nav-foreground hover:bg-background hover:text-foreground",
                  )}
                >
                  <Icon aria-hidden strokeWidth={1.5} className="size-5 shrink-0" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="border-t px-3 pt-4">
        <p className="text-sm font-semibold break-words">{workspaceName}</p>
        {userEmail && (
          <p className="text-[13px] leading-[19px] break-words text-muted-foreground">{userEmail}</p>
        )}
        <div className="mt-3">
          <SignOutButton />
        </div>
      </div>
    </div>
  );
}
