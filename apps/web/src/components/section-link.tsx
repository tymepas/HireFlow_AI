"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

/**
 * A link to a part of the same page. Use it instead of a plain `#` anchor: the router cannot
 * go back to the history entry that one makes. The target needs `tabIndex={-1}`, because the
 * router only scrolls, so a keyboard or screen reader would go on from the link.
 */
export function SectionLink({
  targetId,
  ...props
}: Omit<ComponentProps<typeof Link>, "href" | "onNavigate" | "prefetch"> & { targetId: string }) {
  return (
    <Link
      {...props}
      href={`#${targetId}`}
      prefetch={false}
      onNavigate={() => document.getElementById(targetId)?.focus()}
    />
  );
}
