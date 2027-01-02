"use client";

import { endpoints, type Job, type JobRequirement } from "@hireflow/shared";
import { ArrowLeft, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth";
import { formatDate } from "@/lib/format";
import { useApiData } from "@/lib/use-api-data";
import { cn } from "@/lib/utils";
import { awaitsApproval, canAnalyze, type Notice } from "./analyze-job";
import {
  CATEGORY_LABEL,
  IMPORTANCE_LABEL,
  inOrder,
  isMissingJob,
  jobPlace,
  NO_REQUIREMENTS,
} from "./job-detail";
import { JobStatus } from "./job-status";
import { useJobAnalysis } from "./use-job-analysis";

/** One job with its description, the requirements found in it, and the action that finds them. */
export function JobDetailScreen({ jobId }: { jobId: string }) {
  return (
    <>
      <Button asChild variant="link" className="-mb-4 h-11 self-start px-0 has-[>svg]:px-0">
        <Link href="/jobs">
          <ArrowLeft aria-hidden />
          All jobs
        </Link>
      </Button>
      <JobDetailContent key={jobId} jobId={jobId} />
    </>
  );
}

function JobDetailContent({ jobId }: { jobId: string }) {
  const { api } = useAuth();
  // A missing job is an answer, not a failure: trying again would not help.
  const detail = useApiData(
    useCallback(
      () =>
        api(endpoints.getJob, { params: { jobId } }).catch((error: unknown) => {
          if (isMissingJob(error)) return null;
          throw error;
        }),
      [api, jobId],
    ),
  );
  const analysis = useJobAnalysis(jobId, detail.status === "ready" ? detail.data : undefined);

  // An analysis can answer before the job has loaded, and its answer is newer.
  if (analysis.detail === undefined && detail.status === "loading") {
    return (
      <>
        <PageHeader title="Job details" />
        <LoadingNote>Loading job…</LoadingNote>
      </>
    );
  }
  if (analysis.detail === undefined && detail.status === "error") {
    return (
      <>
        <PageHeader title="Job details" />
        <LoadError message={detail.message} onRetry={detail.reload} />
      </>
    );
  }
  if (!analysis.detail) {
    return (
      <>
        <PageHeader
          title="Job not found"
          description="This job does not exist in your workspace. Check the link, or find the job in the list of all jobs."
        />
        <AnalysisNote phase="idle" notice={analysis.notice} />
      </>
    );
  }

  const { phase, notice } = analysis;
  const { job, requirements } = analysis.detail;
  // The server may not say so yet, but this page is waiting for an analysis.
  const status = phase === "analyzing" ? "ANALYZING" : job.status;
  const mustCheck = analysis.mustCheck || job.status === "ANALYZING";
  return (
    <>
      <div className="space-y-2 [overflow-wrap:anywhere]">
        <PageHeader
          title={job.title}
          description={jobPlace(job)}
          actions={
            (phase !== "idle" || mustCheck || canAnalyze(analysis.detail)) && (
              <AnalysisButton
                phase={phase}
                label={
                  mustCheck
                    ? "Check job status"
                    : job.status === "DRAFT"
                      ? "Analyze JD"
                      : "Analyze JD again"
                }
                onPress={mustCheck ? () => void analysis.check() : analysis.analyze}
              />
            )
          }
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <JobStatus status={status} />
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            Created <time dateTime={job.createdAt}>{formatDate(job.createdAt)}</time>
          </p>
        </div>
      </div>
      <AnalysisNote phase={phase} notice={notice} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Description text={job.description} />
        <Requirements
          status={status}
          requirements={requirements}
          unapproved={awaitsApproval(analysis.detail)}
        />
      </div>
    </>
  );
}

type Phase = ReturnType<typeof useJobAnalysis>["phase"];

const PROGRESS: Record<Phase, { button: string; note: string } | null> = {
  idle: null,
  analyzing: {
    button: "Analyzing…",
    note: "Analyzing this description. This can take a few minutes. Keep this tab open; you can use other HireFlow pages in the meantime.",
  },
  checking: { button: "Checking…", note: "Checking the job…" },
};

/** One button for every step, so that it keeps the keyboard focus while its label changes. */
function AnalysisButton({
  phase,
  label,
  onPress,
}: {
  phase: Phase;
  label: string;
  onPress: () => void;
}) {
  const progress = PROGRESS[phase];
  return (
    // Not `disabled`, which would take the keyboard focus away from the button.
    <Button
      type="button"
      aria-disabled={progress ? true : undefined}
      className="h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      onKeyDown={(event) => {
        // Enter that is still held down would start again as soon as a request fails.
        if (event.repeat && event.key === "Enter") event.preventDefault();
      }}
      onClick={(event) => {
        // The same for the second click of a double click.
        if (!progress && event.detail <= 1) onPress();
      }}
    >
      {progress?.button ?? label}
    </Button>
  );
}

/** Says what is happening, or how the last analysis ended. */
function AnalysisNote({ phase, notice }: { phase: Phase; notice: Notice | null }) {
  const text = useRef<HTMLParagraphElement>(null);
  const progress = PROGRESS[phase];
  const error = !progress && notice?.tone === "error" ? notice.text : null;
  const info = progress?.note ?? (error ? null : notice?.text);

  // The button goes away when there is nothing left to do, and would take the focus along.
  useEffect(() => {
    if (notice && document.activeElement === document.body) {
      text.current?.focus({ preventScroll: true });
    }
  }, [notice]);

  const box = "rounded-lg border bg-card p-4 text-sm";
  return (
    <>
      {/* Always on the page, because screen readers announce changes to it. */}
      <div role="status" className={info ? cn(box, "flex items-start gap-2.5") : "sr-only"}>
        {progress && (
          <LoaderCircle
            aria-hidden
            className="mt-0.5 size-4 shrink-0 animate-spin text-accent-foreground motion-reduce:animate-none"
          />
        )}
        {info && (
          <p ref={text} tabIndex={-1} className="outline-none">
            {info}
          </p>
        )}
      </div>
      {error && (
        <div role="alert" className={box}>
          <p ref={text} tabIndex={-1} className="text-destructive outline-none">
            {error}
          </p>
        </div>
      )}
    </>
  );
}

function Description({ text }: { text: string }) {
  return (
    <section aria-labelledby="job-description" className="rounded-lg border bg-card shadow-xs">
      <h2
        id="job-description"
        className="border-b px-4 py-4 text-[17px] leading-6 font-semibold sm:px-5"
      >
        Job description
      </h2>
      <p className="max-w-prose px-4 py-5 font-serif text-base leading-[25px] [overflow-wrap:anywhere] whitespace-pre-wrap sm:px-5">
        {text}
      </p>
    </section>
  );
}

function Requirements({
  status,
  requirements,
  unapproved,
}: {
  status: Job["status"];
  requirements: JobRequirement[];
  unapproved: boolean;
}) {
  return (
    <section aria-labelledby="job-requirements" className="rounded-lg border bg-card shadow-xs">
      <h2
        id="job-requirements"
        className="border-b px-4 py-4 text-[17px] leading-6 font-semibold sm:px-5"
      >
        Requirements found
      </h2>
      {unapproved && (
        <p className="border-b px-4 py-3 text-sm text-muted-foreground sm:px-5">
          <span className="font-medium text-foreground">Awaiting approval.</span> This job stays a
          draft until a recruiter approves these requirements.
        </p>
      )}
      {requirements.length === 0 ? (
        <div className="space-y-1 px-4 py-5 sm:px-5">
          <h3 className="text-sm font-semibold">No requirements to show</h3>
          <p className="max-w-prose text-sm text-muted-foreground">{NO_REQUIREMENTS[status]}</p>
        </div>
      ) : (
        <ul className="divide-y">
          {inOrder(requirements).map((requirement) => (
            <Requirement key={requirement.id} requirement={requirement} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Requirement({ requirement }: { requirement: JobRequirement }) {
  const { label, description, category, importance, sourceExcerpt } = requirement;
  return (
    <li className="space-y-3 px-4 py-4 [overflow-wrap:anywhere] sm:px-5">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">{label}</h3>
        <p className="text-[13px] leading-[19px] text-muted-foreground">
          <span className="font-medium text-foreground">{IMPORTANCE_LABEL[importance]}</span>
          {" · "}
          {CATEGORY_LABEL[category]}
        </p>
        <p className="text-sm">{description}</p>
      </div>
      <figure className="space-y-1 rounded-md border bg-muted px-3 py-2.5">
        <figcaption className="text-[13px] leading-[19px] text-muted-foreground">
          From the job description
        </figcaption>
        <blockquote className="font-serif text-base leading-[25px] whitespace-pre-line">
          {sourceExcerpt}
        </blockquote>
      </figure>
    </li>
  );
}
