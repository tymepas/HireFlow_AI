"use client";

import {
  AuditEntityTypeSchema,
  endpoints,
  type AuditAction,
  type AuditEntityType,
  type AuditEvent,
} from "@hireflow/shared";
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth";
import { formatDateTime } from "@/lib/format";
import { errorMessage, useApiData } from "@/lib/use-api-data";

export const ACTION: Record<AuditAction, string> = {
  JOB_CREATED: "Created a job",
  JOB_ANALYZED: "Analyzed a job description",
  JOB_ANALYSIS_FAILED: "Could not analyze a job description",
  JOB_REQUIREMENTS_APPROVED: "Approved a job's requirements",
  DOCUMENT_UPLOADED: "Uploaded a document",
  CANDIDATE_CREATED: "Added a candidate",
  CANDIDATE_UPDATED: "Updated a candidate",
  CANDIDATE_DELETED: "Deleted a candidate",
  LEDGER_CREATED: "Created an evidence ledger",
  EVIDENCE_PROPOSED: "Suggested an evidence change",
  EVIDENCE_PROPOSAL_APPROVED: "Approved an evidence change",
  EVIDENCE_PROPOSAL_REJECTED: "Rejected an evidence change",
  INTERVIEW_CREATED: "Started an interview",
  QUESTIONS_GENERATED: "Wrote interview questions",
  NOTE_ADDED: "Added an interview note",
  REPORT_GENERATED: "Saved a report",
  CANDIDATES_QUERIED: "Asked about candidates",
};
const ENTITY: Record<AuditEntityType, string> = {
  JOB: "Jobs",
  CANDIDATE: "Candidates",
  SOURCE_DOCUMENT: "Documents",
  EVIDENCE_LEDGER: "Evidence ledgers",
  EVIDENCE_ITEM: "Evidence entries",
  EVIDENCE_PROPOSAL: "Evidence changes",
  INTERVIEW_SESSION: "Interviews",
  INTERVIEW_NOTE: "Interview notes",
  EVALUATION_REPORT: "Reports",
};
/** Pages that exist for a record. It may have been deleted since, and the page then says so. */
export const PAGE: Partial<Record<AuditEntityType, { path: string; label: string }>> = {
  CANDIDATE: { path: "/candidates", label: "Open candidate" },
  INTERVIEW_SESSION: { path: "/interviews", label: "Open interview" },
  EVALUATION_REPORT: { path: "/reports", label: "Open report" },
};
export const agentName = (name: string | null) =>
  name ? `${name[0]?.toUpperCase()}${name.slice(1).replaceAll("-", " ")} agent` : "System";

export function AuditScreen() {
  const id = useId();
  const [type, setType] = useState<AuditEntityType | null>(null);
  return (
    <section aria-labelledby="audit-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 id="audit-title" className="text-lg font-semibold tracking-tight">
            Audit history
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            Who did what, newest first. Entries cannot be edited and hold no candidate details.
            Choose Reports to find saved reports.
          </p>
        </div>
        <div className="w-full space-y-1.5 sm:w-56">
          <label htmlFor={id} className="text-sm font-medium">
            Show
          </label>
          <select
            id={id}
            value={type ?? ""}
            onChange={(event) =>
              setType(AuditEntityTypeSchema.safeParse(event.target.value).data ?? null)
            }
            className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
          >
            <option value="">Everything</option>
            {AuditEntityTypeSchema.options.map((option) => (
              <option key={option} value={option}>
                {ENTITY[option]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <AuditList key={type} entityType={type} />
    </section>
  );
}

function AuditList({ entityType }: { entityType: AuditEntityType | null }) {
  const { api, state } = useAuth();
  const userId = state.status === "signed_in" ? state.user.id : null;
  const [older, setOlder] = useState<{ items: AuditEvent[]; nextCursor: string | null } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    (cursor?: string) =>
      api(endpoints.listAuditEvents, {
        query: { limit: 30, ...(cursor ? { cursor } : {}), ...(entityType ? { entityType } : {}) },
      }),
    [api, entityType],
  );
  const first = useApiData(useCallback(() => load(), [load]));
  if (first.status === "loading") return <LoadingNote>Loading the history…</LoadingNote>;
  if (first.status === "error") return <LoadError message={first.message} onRetry={first.reload} />;

  const events = [...first.data.items, ...(older?.items ?? [])];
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

  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing has been recorded here yet.</p>;
  }
  return (
    <div className="space-y-4">
      <ol className="divide-y rounded-lg border bg-card">
        {events.map((event) => {
          const page = event.action === "CANDIDATE_DELETED" ? undefined : PAGE[event.entityType];
          return (
            <li
              key={event.id}
              className="grid gap-x-6 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[11rem_1fr_auto]"
            >
              <div className="text-muted-foreground">
                <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time>
                <p>
                  {event.actorType === "RECRUITER"
                    ? event.actorId === userId
                      ? "You"
                      : "Another member"
                    : agentName(event.actorName)}
                </p>
              </div>
              <div className="min-w-0">
                <p className="font-medium">{ACTION[event.action]}</p>
                <p className="text-muted-foreground [overflow-wrap:anywhere]">{event.summary}</p>
              </div>
              {page && event.entityId && (
                <Link
                  href={`${page.path}/${event.entityId}`}
                  className="w-fit text-accent-foreground hover:underline"
                >
                  {page.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {cursor && (
        <Button variant="outline" disabled={pending} onClick={() => void showOlder(cursor)}>
          {pending ? "Loading…" : "Show older"}
        </Button>
      )}
    </div>
  );
}
