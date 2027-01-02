"use client";

import { endpoints } from "@hireflow/shared";
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth";
import { EvidenceLedger } from "@/features/evidence/evidence-ledger";
import { useApiData } from "@/lib/use-api-data";
import { CandidateProfile } from "./candidate-profile";
import { ReadResumeButton } from "./candidates-screen";

/** One candidate: the evidence ledger for a job, then the extracted profile. */
export function CandidateScreen({
  candidateId,
  initialJobId,
}: {
  candidateId: string;
  initialJobId: string | null;
}) {
  const { api } = useAuth();
  const selectId = useId();
  const [chosenJobId, setChosenJobId] = useState(initialJobId);
  const detail = useApiData(
    useCallback(
      () => api(endpoints.getCandidate, { params: { candidateId } }),
      [api, candidateId],
    ),
  );

  if (detail.status === "loading") return <LoadingNote>Loading the candidate…</LoadingNote>;
  if (detail.status === "error") {
    return <LoadError message={detail.message} onRetry={detail.reload} />;
  }
  const { candidate, documents, jobs } = detail.data;
  const job = jobs.find(({ jobId }) => jobId === chosenJobId) ?? jobs[0];
  const contact = [candidate.email, candidate.phone].filter(Boolean).join(" · ");

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <Link href="/candidates" className="text-sm text-accent-foreground hover:underline">
          All candidates
        </Link>
        <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">
          {candidate.displayName}
        </h1>
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {[contact, documents.at(-1)?.fileName].filter(Boolean).join(" · ")}
        </p>
      </header>

      {candidate.status !== "READY" ? (
        <div className="flex flex-wrap items-center gap-4 rounded-lg border bg-card p-5 text-sm">
          <p>
            {candidate.status === "FAILED"
              ? "This resume could not be read. Nothing was lost, so you can try again."
              : "This resume has not been read yet."}
          </p>
          <ReadResumeButton candidateId={candidateId} onDone={detail.reload} />
        </div>
      ) : (
        <>
          {job && (
            <div className="space-y-4">
              {jobs.length > 1 ? (
                <div className="max-w-md space-y-1.5">
                  <label htmlFor={selectId} className="text-sm font-medium">
                    Job
                  </label>
                  <select
                    id={selectId}
                    value={job.jobId}
                    onChange={(event) => setChosenJobId(event.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    {jobs.map(({ jobId, title }) => (
                      <option key={jobId} value={jobId}>
                        {title}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="text-sm">
                  For <span className="font-medium">{job.title}</span>
                </p>
              )}
              <EvidenceLedger jobId={job.jobId} candidateId={candidateId} />
              <Button asChild variant="outline">
                <Link href={`/interviews?job=${job.jobId}&candidate=${candidateId}`}>
                  Prepare an interview
                </Link>
              </Button>
            </div>
          )}
          {candidate.profile && <CandidateProfile profile={candidate.profile} />}
        </>
      )}
    </div>
  );
}
