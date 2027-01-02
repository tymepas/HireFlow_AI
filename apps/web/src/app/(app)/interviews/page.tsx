import type { Metadata } from "next";
import { RequireWorkspace } from "@/features/auth";
import { InterviewsScreen } from "@/features/interviews/interviews-screen";

export const metadata: Metadata = { title: "Interviews" };

export default async function InterviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { job, candidate } = await searchParams;
  return (
    <RequireWorkspace>
      <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.015em]">Interviews</h1>
      <InterviewsScreen
        jobId={typeof job === "string" ? job : null}
        candidateId={typeof candidate === "string" ? candidate : null}
      />
    </RequireWorkspace>
  );
}
