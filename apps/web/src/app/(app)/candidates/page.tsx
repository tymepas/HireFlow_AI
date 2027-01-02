import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { RequireWorkspace } from "@/features/auth";
import { CandidatesScreen } from "@/features/candidates/candidates-screen";

export const metadata: Metadata = { title: "Candidates" };

export default function CandidatesPage() {
  return (
    <RequireWorkspace>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.015em]">Candidates</h1>
        <Button asChild variant="outline">
          <Link href="/candidates/ask">Ask about candidates</Link>
        </Button>
      </header>
      <CandidatesScreen />
    </RequireWorkspace>
  );
}
