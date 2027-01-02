import {
  BriefcaseBusiness,
  ClipboardList,
  House,
  MessageSquareText,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: House },
  { label: "Jobs", href: "/jobs", icon: BriefcaseBusiness },
  { label: "Candidates", href: "/candidates", icon: UsersRound },
  { label: "Interviews", href: "/interviews", icon: MessageSquareText },
  { label: "Reports and audit", href: "/reports", icon: ClipboardList },
];

/** True on the item's own page and the pages below it, so /jobs/123 selects Jobs. */
export function isActivePath(href: string, pathname: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
