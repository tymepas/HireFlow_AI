"use client";

import {
  endpoints,
  type AuditEvent,
  type InterviewListItem,
  type Job,
  type JobDetail,
} from "@hireflow/shared";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, type ReactNode } from "react";
import { LoadError } from "@/components/load-state";
import { SectionLink } from "@/components/section-link";
import { Skeleton } from "@/components/ui/skeleton";
import { ACTION, agentName, PAGE } from "@/features/audit/audit-screen";
import { useAuth } from "@/features/auth";
import { CreateJobButton } from "@/features/jobs/create-job-button";
import { isMissingJob } from "@/features/jobs/job-detail";
import { formatDate, formatDateTime } from "@/lib/format";
import { useApiData, type ApiData } from "@/lib/use-api-data";
import {
  attentionGroups,
  countIn,
  draftsToCheck,
  ENTITY_LABEL,
  eventJobTitle,
  isPlanned,
  isReady,
  PAGE_LIMIT,
  type AttentionGroup,
  type Page,
} from "./dashboard-data";

const RECENT_EVENTS = 8;
const SHOWN_INTERVIEWS = 5;
const LINK =
  "rounded-sm text-sm font-semibold text-accent-foreground underline-offset-4 outline-none hover:text-accent-hover hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";
/** Covers the whole tile. */
const TILE_LINK =
  "underline-offset-4 outline-none group-hover:underline after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50";
const SMALL = "text-[13px] leading-[19px] text-muted-foreground";

const dataOf = <T,>(result: ApiData<T>) => (result.status === "ready" ? result.data : null);

/** What needs the recruiter now. Each part loads by itself, so one failure does not hide the rest. */
export function DashboardScreen() {
  const { api } = useAuth();
  const jobs = useApiData(
    useCallback(() => api(endpoints.listJobs, { query: { limit: PAGE_LIMIT } }), [api]),
  );
  const candidates = useApiData(
    useCallback(() => api(endpoints.listCandidates, { query: { limit: PAGE_LIMIT } }), [api]),
  );
  const interviews = useApiData(
    useCallback(() => api(endpoints.listInterviews, { query: { limit: PAGE_LIMIT } }), [api]),
  );
  const proposals = useApiData(
    useCallback(
      () =>
        api(endpoints.listEvidenceProposals, {
          query: { reviewStatus: "proposed", limit: PAGE_LIMIT },
        }),
      [api],
    ),
  );
  const events = useApiData(
    useCallback(() => api(endpoints.listAuditEvents, { query: { limit: RECENT_EVENTS } }), [api]),
  );

  const jobList = dataOf(jobs)?.items;
  const drafts = useApiData(
    useCallback(async (): Promise<JobDetail[]> => {
      const details = await Promise.all(
        draftsToCheck(jobList ?? []).checked.map(({ id }) =>
          // Deleted since the list was read: nothing to do about it.
          api(endpoints.getJob, { params: { jobId: id } }).catch((error: unknown) => {
            if (isMissingJob(error)) return null;
            throw error;
          }),
        ),
      );
      return details.filter((detail) => detail !== null);
    }, [api, jobList]),
  );

  const sources = [
    { name: "jobs", ...jobs },
    { name: "draft jobs", ...drafts },
    { name: "candidates", ...candidates },
    { name: "interviews", ...interviews },
    { name: "suggested evidence changes", ...proposals },
  ];
  const failed = [...sources, { name: "recent activity", ...events }].filter(
    ({ status }) => status === "error",
  );
  const [failure] = failed;

  return (
    <>
      {failure?.status === "error" && (
        <LoadError
          message={`Could not load ${failed.map(({ name }) => name).join(", ")}. ${failure.message}`}
          onRetry={() => failed.forEach(({ reload }) => reload())}
        />
      )}
      <section aria-labelledby="overview-title">
        <h2 id="overview-title" className="sr-only">
          Overview
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <Metric
            label="Ready jobs"
            href="/jobs"
            data={jobs}
            count={(page) => countIn(page, isReady)}
            hint="Requirements approved"
            noun="jobs"
          />
          <Metric
            label="Candidates"
            href="/candidates"
            data={candidates}
            count={(page) => countIn(page)}
            hint="Across all jobs"
            noun="candidates"
          />
          <Metric
            label="Upcoming interviews"
            href="/interviews"
            data={interviews}
            count={(page) => countIn(page, isPlanned)}
            hint="Created, not started"
            noun="interviews"
          />
          <Metric
            label="Evidence to review"
            href="#attention"
            data={proposals}
            count={(page) => countIn(page)}
            hint="Suggested changes"
            noun="suggestions"
          />
        </ul>
      </section>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        <Card id="attention" title="Needs your attention" className="xl:col-span-2">
          {sources.some(({ status }) => status === "loading") ? (
            <LoadingRows label="Loading what needs your attention…" />
          ) : (
            <Attention
              groups={attentionGroups({
                jobs: dataOf(jobs),
                drafts: dataOf(drafts),
                candidates: dataOf(candidates),
                interviews: dataOf(interviews),
                proposals: dataOf(proposals),
              })}
              hasNoJobs={jobList?.length === 0}
              uncheckedDrafts={draftsToCheck(jobList ?? []).unchecked}
              notLoaded={sources.filter(({ status }) => status === "error").map(({ name }) => name)}
              isPartial={[jobs, candidates, interviews, proposals].some(
                (result) => result.status === "ready" && result.data.nextCursor !== null,
              )}
            />
          )}
        </Card>
        <Card
          id="upcoming-interviews"
          title="Upcoming interviews"
          link={{ text: "All interviews", href: "/interviews" }}
        >
          {interviews.status === "loading" && <LoadingRows label="Loading interviews…" />}
          {interviews.status === "error" && <NotLoaded>Interviews could not be loaded.</NotLoaded>}
          {interviews.status === "ready" && <UpcomingInterviews page={interviews.data} />}
        </Card>
      </div>
      <Card
        id="recent-activity"
        title="Recent activity"
        link={{ text: "Full audit history", href: "/reports" }}
      >
        {events.status === "loading" && <LoadingRows label="Loading recent activity…" />}
        {events.status === "error" && <NotLoaded>Recent activity could not be loaded.</NotLoaded>}
        {events.status === "ready" && (
          <Activity
            events={events.data.items}
            jobs={jobList ?? []}
            interviews={dataOf(interviews)?.items ?? []}
          />
        )}
      </Card>
    </>
  );
}

function Card({
  id,
  title,
  link,
  className,
  children,
}: {
  id: string;
  title: string;
  link?: { text: string; href: string };
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      className={`min-w-0 scroll-mt-20 rounded-lg border bg-card shadow-xs outline-none lg:scroll-mt-8 ${className ?? ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b px-4 py-4 sm:px-5">
        <h2 id={`${id}-title`} className="text-[17px] leading-6 font-semibold">
          {title}
        </h2>
        {link && (
          <Link href={link.href} className={LINK}>
            {link.text}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function LoadingRows({ label }: { label: string }) {
  return (
    <div role="status" className="divide-y">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map((row) => (
        <div key={row} className="space-y-2 px-4 py-4 sm:px-5">
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-3.5 w-3/5" />
        </div>
      ))}
    </div>
  );
}

// The alert at the top says why, and has the button to try again.
const NotLoaded = ({ children }: { children: string }) => (
  <p className="px-4 py-5 text-sm text-muted-foreground sm:px-5">{children}</p>
);

function Metric<T>({
  label,
  href,
  data,
  count,
  hint,
  noun,
}: {
  label: string;
  href: string;
  data: ApiData<Page<T>>;
  count: (page: Page<T>) => ReturnType<typeof countIn>;
  hint: string;
  noun: string;
}) {
  const result = data.status === "ready" ? count(data.data) : null;
  return (
    <li className="group relative min-w-0 rounded-lg border bg-card p-4 shadow-xs sm:px-5">
      <h3 className="text-sm font-medium">
        {href.startsWith("#") ? (
          <SectionLink targetId={href.slice(1)} className={TILE_LINK}>
            {label}
          </SectionLink>
        ) : (
          <Link href={href} className={TILE_LINK}>
            {label}
          </Link>
        )}
      </h3>
      {data.status === "loading" && (
        <div role="status" className="space-y-2 pt-2">
          <span className="sr-only">Loading {label.toLowerCase()}…</span>
          <Skeleton className="h-7 w-12" />
          <Skeleton className="h-3.5 w-28" />
        </div>
      )}
      {data.status === "error" && (
        <>
          <p aria-hidden className="mt-1 text-[28px] leading-[34px] font-semibold text-muted-foreground">
            –
          </p>
          <p className={SMALL}>Not available</p>
        </>
      )}
      {result && (
        <>
          <p className="mt-1 text-[28px] leading-[34px] font-semibold text-primary tabular-nums">
            {result.text}
          </p>
          <p className={SMALL}>
            {result.isPartial ? `In the ${PAGE_LIMIT} newest ${noun}. There are more.` : hint}
          </p>
        </>
      )}
    </li>
  );
}

function Attention({
  groups,
  hasNoJobs,
  uncheckedDrafts,
  notLoaded,
  isPartial,
}: {
  groups: AttentionGroup[];
  hasNoJobs: boolean;
  uncheckedDrafts: number;
  notLoaded: string[];
  isPartial: boolean;
}) {
  const limits = [
    notLoaded.length > 0 && `Not checked, because it could not be loaded: ${notLoaded.join(", ")}.`,
    uncheckedDrafts > 0 &&
      `${uncheckedDrafts} older ${uncheckedDrafts === 1 ? "draft was" : "drafts were"} not checked. Find them in Jobs.`,
    isPartial && `Only the ${PAGE_LIMIT} newest records of each kind are checked.`,
  ].filter((text) => text !== false);

  return (
    <>
      {groups.length > 0 && (
        <div className="divide-y">
          {groups.map(({ id, heading, count, items, more }) => (
            <section key={id} aria-labelledby={`attention-${id}`} className="px-4 py-4 sm:px-5">
              <h3
                id={`attention-${id}`}
                className="flex items-center gap-2 text-[13px] leading-[19px] font-medium text-muted-foreground"
              >
                {heading}{" "}
                <span className="rounded-full border px-2 text-xs leading-[18px] font-semibold text-foreground tabular-nums">
                  {count}
                </span>
              </h3>
              <ul>
                {items.map(({ key, title, detail, href, action, subject }) => (
                  <li
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-x-6 pt-3 sm:flex-nowrap"
                  >
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <p className="text-sm font-semibold">{title}</p>
                      <p className={SMALL}>{detail}</p>
                    </div>
                    <Link href={href} className={`${LINK} inline-flex min-h-11 shrink-0 items-center`}>
                      {action}
                      {subject && <span className="sr-only"> {subject}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
              {more && (
                <Link href={more.href} className={`${LINK} mt-1 inline-flex min-h-11 items-center`}>
                  {more.text}
                </Link>
              )}
            </section>
          ))}
        </div>
      )}
      {groups.length === 0 && hasNoJobs && (
        <div className="space-y-4 px-4 py-5 sm:px-5">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold">No jobs yet</h3>
            <p className="max-w-prose text-sm text-muted-foreground">
              Create a job from its description. Its requirements will wait here for your approval.
            </p>
          </div>
          <CreateJobButton />
        </div>
      )}
      {/* Only said when everything was checked. */}
      {groups.length === 0 && !hasNoJobs && limits.length === 0 && (
        <p className="flex items-center gap-2 px-4 py-5 text-sm sm:px-5">
          <CircleCheck aria-hidden className="size-4 shrink-0 text-accent-foreground" />
          Nothing is waiting for you.
        </p>
      )}
      {groups.length === 0 && !hasNoJobs && limits.length > 0 && (
        <NotLoaded>Nothing was found in what could be checked.</NotLoaded>
      )}
      {limits.length > 0 && (
        <p className={`border-t px-4 py-3 sm:px-5 ${SMALL}`}>{limits.join(" ")}</p>
      )}
    </>
  );
}

function UpcomingInterviews({ page }: { page: Page<InterviewListItem> }) {
  const planned = page.items.filter(isPlanned);
  const hidden = planned.length - SHOWN_INTERVIEWS;
  return (
    <>
      {planned.length === 0 ? (
        <div className="space-y-1 px-4 py-5 text-sm sm:px-5">
          <p className="font-semibold">No upcoming interviews</p>
          <p className="text-muted-foreground">
            Start one from Interviews, once a job is ready and has candidates.
          </p>
        </div>
      ) : (
        <ul className="divide-y">
          {planned.slice(0, SHOWN_INTERVIEWS).map((interview) => (
            <li key={interview.id} className="px-4 py-3.5 [overflow-wrap:anywhere] sm:px-5">
              <Link href={`/interviews/${interview.id}`} className={LINK}>
                {interview.candidateName}: {interview.title}
              </Link>
              <p className={SMALL}>{interview.jobTitle}</p>
              <p className={SMALL}>
                Created <time dateTime={interview.createdAt}>{formatDate(interview.createdAt)}</time>
              </p>
            </li>
          ))}
        </ul>
      )}
      {(planned.length > 0 || page.nextCursor) && (
        <p className={`border-t px-4 py-3 sm:px-5 ${SMALL}`}>
          {hidden > 0 && `${hidden} more in Interviews. `}
          {page.nextCursor && `Only the ${PAGE_LIMIT} newest interviews are checked. `}
          {planned.length > 0 && "HireFlow does not store interview dates, so the newest come first."}
        </p>
      )}
    </>
  );
}

/** The audit screen has no link for jobs. */
const EVENT_PAGE: typeof PAGE = { ...PAGE, JOB: { path: "/jobs", label: "Open job" } };

/** Fixed words for each action. The recorded summaries are left to the audit history. */
function Activity({
  events,
  jobs,
  interviews,
}: {
  events: AuditEvent[];
  jobs: Job[];
  interviews: InterviewListItem[];
}) {
  const { state } = useAuth();
  const userId = state.status === "signed_in" ? state.user.id : null;
  if (events.length === 0) return <NotLoaded>Nothing has been recorded yet.</NotLoaded>;
  return (
    <ol className="divide-y">
      {events.map((event) => {
        const page = event.action === "CANDIDATE_DELETED" ? undefined : EVENT_PAGE[event.entityType];
        const jobTitle = eventJobTitle(event, jobs, interviews);
        const actor =
          event.actorType !== "RECRUITER"
            ? agentName(event.actorName)
            : event.actorId === userId
              ? "You"
              : "Another member";
        return (
          <li
            key={event.id}
            className="grid gap-x-6 gap-y-1 px-4 py-3.5 sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:items-center sm:px-5"
          >
            <span className="w-fit rounded-sm border px-2 text-xs leading-5 font-medium text-nav-foreground">
              {ENTITY_LABEL[event.entityType]}
            </span>
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="text-sm font-semibold">{ACTION[event.action]}</p>
              <p className={SMALL}>
                {jobTitle && `${jobTitle} · `}
                {actor} · <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time>
              </p>
            </div>
            {page && event.entityId && (
              <Link href={`${page.path}/${event.entityId}`} className={`${LINK} w-fit`}>
                {page.label}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}
