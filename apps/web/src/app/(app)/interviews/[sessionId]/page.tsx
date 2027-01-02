import type { Metadata } from "next";
import { RequireWorkspace } from "@/features/auth";
import { InterviewStudio } from "@/features/interviews/interview-studio";

export const metadata: Metadata = { title: "Interview" };

export default async function InterviewPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  return (
    <RequireWorkspace>
      <InterviewStudio sessionId={sessionId} />
    </RequireWorkspace>
  );
}
