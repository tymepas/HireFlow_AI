import type { Metadata } from "next";
import { JobDetailScreen } from "@/features/jobs/job-detail-screen";

export const metadata: Metadata = { title: "Job details" };

export default async function JobDetailPage({ params }: PageProps<"/jobs/[jobId]">) {
  const { jobId } = await params;
  return <JobDetailScreen jobId={jobId} />;
}
