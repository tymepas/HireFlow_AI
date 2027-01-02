import type { Metadata } from "next";
import { ApiStatus } from "@/components/api-status";
import { PageHeader } from "@/components/shell/page-header";
import { DashboardScreen } from "@/features/dashboard/dashboard-screen";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="What is waiting for you across jobs, candidates and interviews."
      />
      <DashboardScreen />
      <ApiStatus />
    </>
  );
}
