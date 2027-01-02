import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { CreateJobForm } from "@/features/jobs/create-job-form";

export const metadata: Metadata = { title: "Create job" };

export default function CreateJobPage() {
  return (
    <>
      <PageHeader
        title="Create job"
        description="Describe the role. The description is what candidates will be compared with."
      />
      <CreateJobForm />
    </>
  );
}
