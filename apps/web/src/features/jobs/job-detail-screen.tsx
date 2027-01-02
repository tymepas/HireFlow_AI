"use client";

import { endpoints, type Job, type JobDetail, type JobRequirement } from "@hireflow/shared";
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
import { awaitsApproval, canAnalyze, statusOf, WHY_DISCARDED, type Notice } from "./analyze-job";
import { isPartlyKept, markSources, type Discarded, type Segment } from "./discarded-sources";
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

  const { phase, notice, discarded } = analysis;
  const { job, requirements } = analysis.detail;
  // The server may not say so yet, but this page is waiting for an analysis.
  const status = phase === "analyzing" ? "ANALYZING" : statusOf(job);
  const mustCheck = analysis.mustCheck || statusOf(job) === "ANALYZING";
  const { segments, markOf } = markSources(job.description, discarded?.sources ?? []);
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
                    : job.status === "DRAFT" && requirements.length === 0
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
        <Description segments={segments} />
        <div className="space-y-6">
          <Requirements
            status={status}
            requirements={requirements}
            unapproved={awaitsApproval(analysis.detail)}
          />
          {discarded && (
            <NotAccepted discarded={discarded} markOf={markOf} requirements={requirements} />
          )}
        </div>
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

const markId = (mark: number) => `discarded-passage-${mark + 1}`;

function Description({ segments }: { segments: Segment[] }) {
  return (
    <section aria-labelledby="job-description" className="rounded-lg border bg-card shadow-xs">
      <h2
        id="job-description"
        className="border-b px-4 py-4 text-[17px] leading-6 font-semibold sm:px-5"
      >
        Job description
      </h2>
      {segments.some(({ mark }) => mark !== null) && (
        <p className="border-b px-4 py-3 text-sm text-muted-foreground sm:px-5">
          The <span className="bg-source-highlight text-foreground">highlighted passages</span> are
          the ones listed under “Not accepted as requirements”.
        </p>
      )}
      <p className="max-w-prose px-4 py-5 font-serif text-base leading-[25px] [overflow-wrap:anywhere] whitespace-pre-wrap sm:px-5">
        {segments.map(({ text, mark }, index) =>
          mark === null ? (
            text
          ) : (
            // Can take the focus, so that a keyboard or screen reader goes on from here.
            <mark
              key={index}
              id={markId(mark)}
              tabIndex={-1}
              className="scroll-mt-24 bg-source-highlight text-inherit outline-none target:ring-2 target:ring-ring"
            >
              {text}
            </mark>
          ),
        )}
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
          draft until a recruiter approves these requirements. Analyzing it again replaces this
          list, unless evidence or interview questions already depend on it.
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

/** What the analysis suggested and the API did not save, in the description's own words. */
function NotAccepted({
  discarded: { count, sources },
  markOf,
  requirements,
}: {
  discarded: Discarded;
  markOf: (number | null)[];
  requirements: JobDetail["requirements"];
}) {
  return (
    <section aria-labelledby="not-accepted" className="rounded-lg border bg-card shadow-xs">
      <h2 id="not-accepted" className="border-b px-4 py-4 text-[17px] leading-6 font-semibold sm:px-5">
        Not accepted as requirements
      </h2>
      <div className="space-y-2 border-b px-4 py-3 text-sm text-muted-foreground last:border-b-0 sm:px-5">
        <p>
          <span className="font-medium text-foreground">
            {count} {count === 1 ? "suggestion was" : "suggestions were"} discarded,
          </span>{" "}
          {WHY_DISCARDED}. {count === 1 ? "It is" : "They are"} not part of this job’s requirements.
        </p>
        {sources.length === 0 ? (
          <p>
            {count === 1 ? "It quoted" : "They quoted"} no text that is in the description, so there
            is no passage to compare.
          </p>
        ) : (
          <p>
            Compare {sources.length === 1 ? "this passage" : "these passages"} with the description,
            in case a real requirement is missing above.
            {sources.length < count &&
              " There are fewer passages than suggestions, because some share a passage or quoted no text that is in the description."}{" "}
            This list is not saved, so it is gone after a reload.
          </p>
        )}
      </div>
      {sources.length > 0 && (
        <ol className="divide-y">
          {sources.map((source, index) => {
            const mark = markOf[index] ?? null;
            return (
              <li key={source.start} className="space-y-2 px-4 py-4 [overflow-wrap:anywhere] sm:px-5">
                <blockquote className="font-serif text-base leading-[25px] whitespace-pre-line">
                  {source.excerpt}
                </blockquote>
                {source.truncated && (
                  <p className="text-[13px] leading-[19px] text-muted-foreground">
                    Only part of this long passage is shown.
                  </p>
                )}
                {isPartlyKept(source, { requirements }) && (
                  <p className="text-[13px] leading-[19px] text-muted-foreground">
                    Something else in this passage was kept as a requirement.
                  </p>
                )}
                {mark !== null && (
                  <Button asChild variant="link" className="h-11 px-0">
                    <a href={`#${markId(mark)}`}>Show passage {index + 1} in the description</a>
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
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
