import type { Metadata } from "next";
import { ApiStatus } from "@/components/api-status";
import { ComingSoon } from "@/components/shell/coming-soon";
import { PageHeader } from "@/components/shell/page-header";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" />
      <ComingSoon>
        Today’s interviews, items waiting for your review and evidence by job will appear here.
      </ComingSoon>
      <ApiStatus />
    </>
  );
}
