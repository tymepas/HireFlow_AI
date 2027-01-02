import type { Metadata } from "next";
import { RequireWorkspace } from "@/features/auth";
import { CandidateScreen } from "@/features/candidates/candidate-screen";

export const metadata: Metadata = { title: "Candidate" };

export default async function CandidatePage({
  params,
  searchParams,
}: {
  params: Promise<{ candidateId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { candidateId } = await params;
  const { job } = await searchParams;
  return (
    <RequireWorkspace>
      <CandidateScreen
        candidateId={candidateId}
        initialJobId={typeof job === "string" ? job : null}
      />
    </RequireWorkspace>
  );
}
