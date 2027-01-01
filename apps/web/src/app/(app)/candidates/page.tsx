import type { Metadata } from "next";
import { ComingSoon } from "@/components/shell/coming-soon";
import { PageHeader } from "@/components/shell/page-header";

export const metadata: Metadata = { title: "Candidates" };

export default function CandidatesPage() {
  return (
    <>
      <PageHeader title="Candidates" />
      <ComingSoon>Candidates and their evidence ledgers will appear here.</ComingSoon>
    </>
  );
}
