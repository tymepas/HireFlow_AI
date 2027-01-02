"use client";

import { endpoints, type InterviewSessionStatus } from "@hireflow/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useId, useState, type FormEvent } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth";
import { formatDate } from "@/lib/format";
import { errorMessage, useApiData } from "@/lib/use-api-data";

export const INTERVIEW_STATUS: Record<InterviewSessionStatus, string> = {
  PLANNED: "Planned",
  IN_PROGRESS: "In progress",
  COMPLETED: "Report saved",
};
const SELECT = "h-9 w-full rounded-md border border-input bg-card px-3 text-sm";

/** Starts interviews and lists the earlier ones. */
export function InterviewsScreen(initial: { jobId: string | null; candidateId: string | null }) {
  const { api } = useAuth();
  const loaded = useApiData(
    useCallback(
      () =>
        Promise.all([
          api(endpoints.listJobs, { query: { limit: 100 } }),
          api(endpoints.listInterviews, { query: { limit: 100 } }),
        ]),
      [api],
    ),
  );
  if (loaded.status === "loading") return <LoadingNote>Loading interviews…</LoadingNote>;
  if (loaded.status === "error") return <LoadError message={loaded.message} onRetry={loaded.reload} />;
  const [jobs, interviews] = loaded.data;
  const ready = jobs.items.filter(({ status }) => status === "READY");

  return (
    <div className="space-y-8">
      {ready.length > 0 ? (
        <StartInterview jobs={ready} initial={initial} />
      ) : (
        <div className="space-y-1 rounded-lg border bg-card p-6 text-sm">
          <p className="font-medium">No job is ready for interviews</p>
          <p className="text-muted-foreground">
            Questions come from a job&apos;s approved requirements, so approve those first.
          </p>
        </div>
      )}
      <section aria-labelledby="interview-list" className="space-y-3">
        <h2 id="interview-list" className="text-lg font-semibold tracking-tight">
          Your team&apos;s interviews
        </h2>
        {interviews.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No interviews yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {interviews.items.map((interview) => (
              <li
                key={interview.id}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3"
              >
                <div className="min-w-0">
                  <Link
                    href={`/interviews/${interview.id}`}
                    className="font-medium text-accent-foreground [overflow-wrap:anywhere] hover:underline"
                  >
                    {interview.candidateName}: {interview.title}
                  </Link>
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {interview.jobTitle}, {formatDate(interview.createdAt)}
                  </p>
                </div>
                <span className="text-sm">{INTERVIEW_STATUS[interview.status]}</span>
              </li>
            ))}
          </ul>
        )}
        {interviews.nextCursor && (
          <p className="text-sm text-muted-foreground">Showing the 100 most recent interviews.</p>
        )}
      </section>
    </div>
  );
}

function StartInterview({
  jobs,
  initial,
}: {
  jobs: { id: string; title: string }[];
  initial: { jobId: string | null; candidateId: string | null };
}) {
  const { api } = useAuth();
  const router = useRouter();
  const id = useId();
  const [jobId, setJobId] = useState(
    jobs.find((job) => job.id === initial.jobId)?.id ?? jobs[0]?.id ?? "",
  );
  const [chosen, setChosen] = useState(initial.candidateId);
  const [title, setTitle] = useState("Technical interview");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const candidates = useApiData(
    useCallback(
      () => api(endpoints.listCandidates, { query: { jobId, limit: 100 } }),
      [api, jobId],
    ),
  );
  const options = candidates.status === "ready" ? candidates.data.items : [];
  const candidateId = (options.find((item) => item.id === chosen) ?? options[0])?.id;

  const start = async (event: FormEvent) => {
    event.preventDefault();
    if (!candidateId) return;
    setPending(true);
    setError(null);
    try {
      const session = await api(endpoints.createInterview, {
        body: { jobId, candidateId, title: title.trim() },
      });
      router.push(`/interviews/${session.id}`);
    } catch (failure) {
      setError(errorMessage(failure));
      setPending(false);
    }
  };

  return (
    <section aria-labelledby="start-interview" className="space-y-4 rounded-lg border bg-card p-5">
      <h2 id="start-interview" className="text-lg font-semibold tracking-tight">
        Start an interview
      </h2>
      <form onSubmit={(event) => void start(event)} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-job`}>Job</Label>
            <select
              id={`${id}-job`}
              value={jobId}
              onChange={(event) => setJobId(event.target.value)}
              className={SELECT}
            >
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-candidate`}>Candidate</Label>
            <select
              id={`${id}-candidate`}
              value={candidateId ?? ""}
              disabled={options.length === 0}
              onChange={(event) => setChosen(event.target.value)}
              className={SELECT}
            >
              {options.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.displayName}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-title`}>Title</Label>
            <Input
              id={`${id}-title`}
              value={title}
              maxLength={200}
              required
              pattern=".*\S.*"
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
        </div>
        {candidates.status === "ready" && options.length === 0 && (
          <p className="text-sm text-muted-foreground">This job has no candidates yet.</p>
        )}
        {candidates.status === "error" && (
          <LoadError message={candidates.message} onRetry={candidates.reload} />
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={pending || !candidateId}>
          {pending ? "Starting…" : "Start interview"}
        </Button>
      </form>
    </section>
  );
}
