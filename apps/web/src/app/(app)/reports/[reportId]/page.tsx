import type { Metadata } from "next";
import { RequireWorkspace } from "@/features/auth";
import { ReportScreen } from "@/features/reports/report-screen";

export const metadata: Metadata = { title: "Evaluation report" };

export default async function ReportPage({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  return (
    <RequireWorkspace>
      <ReportScreen reportId={reportId} />
    </RequireWorkspace>
  );
}
