import type { Metadata } from "next";
import { ComingSoon } from "@/components/shell/coming-soon";
import { PageHeader } from "@/components/shell/page-header";

export const metadata: Metadata = { title: "Interviews" };

export default function InterviewsPage() {
  return (
    <>
      <PageHeader title="Interviews" />
      <ComingSoon>Interview questions, notes and proposed evidence updates will appear here.</ComingSoon>
    </>
  );
}
