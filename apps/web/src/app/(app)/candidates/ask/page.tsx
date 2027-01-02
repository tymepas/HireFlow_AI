import type { Metadata } from "next";
import Link from "next/link";
import { RequireWorkspace } from "@/features/auth";
import { QueryScreen } from "@/features/queries/query-screen";

export const metadata: Metadata = { title: "Ask about candidates" };

export default function AskPage() {
  return (
    <RequireWorkspace>
      <header className="space-y-1">
        <Link href="/candidates" className="text-sm text-accent-foreground hover:underline">
          All candidates
        </Link>
        <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.015em]">
          Ask about candidates
        </h1>
      </header>
      <QueryScreen />
    </RequireWorkspace>
  );
}
