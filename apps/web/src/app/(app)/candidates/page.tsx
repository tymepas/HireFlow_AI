import type { Metadata } from "next";
import { RequireWorkspace } from "@/features/auth";
import { CandidatesScreen } from "@/features/candidates/candidates-screen";

export const metadata: Metadata = { title: "Candidates" };

export default function CandidatesPage() {
  return (
    <RequireWorkspace>
      <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.015em]">Candidates</h1>
      <CandidatesScreen />
    </RequireWorkspace>
  );
}
