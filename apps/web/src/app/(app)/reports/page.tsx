import type { Metadata } from "next";
import { ComingSoon } from "@/components/shell/coming-soon";
import { PageHeader } from "@/components/shell/page-header";

export const metadata: Metadata = { title: "Reports and audit" };

export default function ReportsPage() {
  return (
    <>
      <PageHeader title="Reports and audit" />
      <ComingSoon>Evaluation reports and the history of approved changes will appear here.</ComingSoon>
    </>
  );
}
