"use client";

import { endpoints, type Job } from "@hireflow/shared";
import Link from "next/link";
import { useCallback, useState } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth";
import { formatDate } from "@/lib/format";
import { errorMessage, useApiData } from "@/lib/use-api-data";
import { CreateJobButton } from "./create-job-button";
import { jobPlace } from "./job-detail";
import { JobStatus } from "./job-status";

/** The workspace's jobs, newest first, one page at a time. */
export function JobsScreen() {
  const { api } = useAuth();
  const [older, setOlder] = useState<{ items: Job[]; nextCursor: string | null } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    (cursor?: string) => api(endpoints.listJobs, { query: cursor ? { cursor } : {} }),
    [api],
  );
  const first = useApiData(useCallback(() => load(), [load]));

  if (first.status === "loading") return <LoadingNote>Loading jobs…</LoadingNote>;
  if (first.status === "error") return <LoadError message={first.message} onRetry={first.reload} />;

  const jobs = [...first.data.items, ...(older?.items ?? [])];
  const cursor = older ? older.nextCursor : first.data.nextCursor;
  const showOlder = async (from: string) => {
    setPending(true);
    setError(null);
    try {
      const page = await load(from);
      setOlder({ items: [...(older?.items ?? []), ...page.items], nextCursor: page.nextCursor });
    } catch (failure) {
      setError(errorMessage(failure));
    }
    setPending(false);
  };

  if (jobs.length === 0) return <NoJobs />;
  return (
    <div className="space-y-4">
      <section aria-labelledby="job-list" className="rounded-lg border bg-card shadow-xs">
        <h2 id="job-list" className="border-b px-4 py-4 text-[17px] leading-6 font-semibold sm:px-5">
          All jobs
        </h2>
        <ul className="divide-y">
          {jobs.map((job) => (
            <JobRow key={job.id} job={job} />
          ))}
        </ul>
      </section>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {cursor && (
        <Button
          variant="outline"
          className="h-11"
          disabled={pending}
          onClick={() => void showOlder(cursor)}
        >
          {pending ? "Loading…" : "Show older"}
        </Button>
      )}
    </div>
  );
}

function JobRow({ job }: { job: Job }) {
  const place = jobPlace(job);
  return (
    <li className="group relative flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:grid sm:grid-cols-[minmax(0,1fr)_9rem_11rem] sm:px-5">
      <div className="w-full min-w-0 [overflow-wrap:anywhere]">
        <h3 className="text-sm font-semibold">
          {/* The link covers the whole row. */}
          <Link
            href={`/jobs/${job.id}`}
            className="underline-offset-4 outline-none group-hover:underline after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
          >
            {job.title}
          </Link>
        </h3>
        {place && <p className="text-[13px] leading-[19px] text-muted-foreground">{place}</p>}
      </div>
      <JobStatus status={job.status} />
      <p className="text-[13px] leading-[19px] text-muted-foreground">
        Created <time dateTime={job.createdAt}>{formatDate(job.createdAt)}</time>
      </p>
    </li>
  );
}

function NoJobs() {
  return (
    <section className="space-y-4 rounded-lg border bg-card p-5 shadow-xs">
      <div className="space-y-1">
        <h2 className="text-[17px] leading-6 font-semibold">No jobs yet</h2>
        <p className="max-w-prose text-sm text-muted-foreground">
          Create a job from its description to start comparing candidates with its requirements.
        </p>
      </div>
      <CreateJobButton />
    </section>
  );
}
