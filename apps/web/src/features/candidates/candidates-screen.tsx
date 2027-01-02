"use client";

import { endpoints, type Candidate, type CandidateStatus, type Job } from "@hireflow/shared";
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth";
import { formatDate } from "@/lib/format";
import { errorMessage, useApiData } from "@/lib/use-api-data";
import { ResumeUpload } from "./resume-upload";

const STATUS: Record<CandidateStatus, string> = {
  PROCESSING: "Resume not read yet",
  READY: "Ready",
  FAILED: "Could not read the resume",
};

/** Candidates for one job at a time, with resume upload. */
export function CandidatesScreen() {
  const { api } = useAuth();
  const selectId = useId();
  const [chosenJobId, setChosenJobId] = useState<string | null>(null);
  const jobs = useApiData(
    useCallback(() => api(endpoints.listJobs, { query: { limit: 100 } }), [api]),
  );

  if (jobs.status === "loading") return <LoadingNote>Loading jobs…</LoadingNote>;
  if (jobs.status === "error") return <LoadError message={jobs.message} onRetry={jobs.reload} />;
  const options = jobs.data.items;
  // Only a READY job takes resumes, so one of those comes first.
  const job =
    options.find(({ id }) => id === chosenJobId) ??
    options.find(({ status }) => status === "READY") ??
    options[0];
  if (!job) {
    return (
      <div className="space-y-1 rounded-lg border bg-card p-6 text-sm">
        <p className="font-medium">There are no jobs yet</p>
        <p className="text-muted-foreground">
          Resumes are compared with a job&apos;s requirements, so add a job first.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="max-w-md space-y-1.5">
        <label htmlFor={selectId} className="text-sm font-medium">
          Job
        </label>
        <select
          id={selectId}
          value={job.id}
          onChange={(event) => setChosenJobId(event.target.value)}
          className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
        >
          {options.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </div>
      <JobCandidates key={job.id} job={job} />
    </div>
  );
}

/** Why a job takes no resumes. The API refuses them too. */
function NoUploads({ job }: { job: Job }) {
  return (
    <div className="space-y-1 rounded-lg border bg-card p-6 text-sm">
      {job.status === "ARCHIVED" ? (
        <p className="font-medium">This job is archived, so resumes cannot be added to it</p>
      ) : (
        <>
          <p className="font-medium">Approve this job&apos;s requirements before adding resumes</p>
          <p className="text-muted-foreground">
            Resumes are compared with approved requirements only.{" "}
            <Link href={`/jobs/${job.id}`} className="font-medium text-accent-foreground hover:underline">
              Review the requirements
            </Link>
          </p>
        </>
      )}
    </div>
  );
}

function JobCandidates({ job }: { job: Job }) {
  const jobId = job.id;
  const { api } = useAuth();
  const candidates = useApiData(
    useCallback(
      () => api(endpoints.listCandidates, { query: { jobId, limit: 100 } }),
      [api, jobId],
    ),
  );
  return (
    <>
      {job.status === "READY" ? (
        <ResumeUpload jobId={jobId} onChange={candidates.reload} />
      ) : (
        <NoUploads job={job} />
      )}
      {candidates.status === "loading" && <LoadingNote>Loading candidates…</LoadingNote>}
      {candidates.status === "error" && (
        <LoadError message={candidates.message} onRetry={candidates.reload} />
      )}
      {candidates.status === "ready" && (
        <CandidateList
          candidates={candidates.data.items}
          hasMore={candidates.data.nextCursor !== null}
          jobId={jobId}
          onChange={candidates.reload}
        />
      )}
    </>
  );
}

function CandidateList({
  candidates,
  hasMore,
  jobId,
  onChange,
}: {
  candidates: Candidate[];
  hasMore: boolean;
  jobId: string;
  onChange: () => void;
}) {
  if (candidates.length === 0) {
    return <p className="text-sm text-muted-foreground">No candidates for this job yet.</p>;
  }
  return (
    <section aria-labelledby="candidate-list" className="space-y-3">
      <h2 id="candidate-list" className="text-lg font-semibold tracking-tight">
        Candidates
      </h2>
      <ul className="divide-y rounded-lg border bg-card">
        {candidates.map((candidate) => (
          <li
            key={candidate.id}
            className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3"
          >
            <div className="min-w-0">
              <Link
                href={`/candidates/${candidate.id}?job=${jobId}`}
                className="font-medium text-accent-foreground [overflow-wrap:anywhere] hover:underline"
              >
                {candidate.displayName}
              </Link>
              <p className="text-sm text-muted-foreground">Added {formatDate(candidate.createdAt)}</p>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <span className={candidate.status === "FAILED" ? "text-destructive" : undefined}>
                {STATUS[candidate.status]}
              </span>
              {candidate.status !== "READY" && (
                <ReadResumeButton candidateId={candidate.id} onDone={onChange} />
              )}
            </div>
          </li>
        ))}
      </ul>
      {hasMore && (
        <p className="text-sm text-muted-foreground">Showing the 100 most recent candidates.</p>
      )}
      <p className="text-sm text-muted-foreground">Newest first. The order is not a ranking.</p>
    </section>
  );
}

/** Starts or repeats profile extraction. The API refuses if it is already running. */
export function ReadResumeButton({
  candidateId,
  onDone,
}: {
  candidateId: string;
  onDone: () => void;
}) {
  const { api } = useAuth();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setMessage(null);
          try {
            await api(endpoints.processCandidate, { params: { candidateId } });
          } catch (error) {
            setMessage(errorMessage(error));
          }
          setPending(false);
          onDone();
        }}
      >
        {pending ? "Reading…" : "Read resume"}
      </Button>
      {message && (
        <span role="alert" className="text-sm text-destructive">
          {message}
        </span>
      )}
    </span>
  );
}
