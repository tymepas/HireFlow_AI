import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { CreateJobButton } from "@/features/jobs/create-job-button";
import { JobsScreen } from "@/features/jobs/jobs-screen";

export const metadata: Metadata = { title: "Jobs" };

export default function JobsPage() {
  return (
    <>
      <PageHeader
        title="Jobs"
        description="Each job starts with a description. HireFlow turns it into requirements you confirm."
        actions={<CreateJobButton />}
      />
      <JobsScreen />
    </>
  );
}
