"use client";

import { endpoints } from "@hireflow/shared";
import Link from "next/link";
import { useCallback } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { useAuth } from "@/features/auth";
import { EvidenceClaim } from "@/features/evidence/evidence-claim";
import { EvidenceStateLabel } from "@/features/evidence/evidence-state";
import { formatDateTime } from "@/lib/format";
import { useApiData } from "@/lib/use-api-data";

/** A saved report: approved evidence at one moment, with no score or recommendation. */
export function ReportScreen({ reportId }: { reportId: string }) {
  const { api } = useAuth();
  const loaded = useApiData(
    useCallback(async () => {
      const report = await api(endpoints.getReport, { params: { reportId } });
      const interview = await api(endpoints.getInterview, {
        params: { sessionId: report.sessionId },
      });
      const job = await api(endpoints.getJob, { params: { jobId: interview.session.jobId } });
      return { report, interview, requirements: job.requirements };
    }, [api, reportId]),
  );
  if (loaded.status === "loading") return <LoadingNote>Loading the report…</LoadingNote>;
  if (loaded.status === "error") return <LoadError message={loaded.message} onRetry={loaded.reload} />;

  const { report, interview, requirements } = loaded.data;
  const byId = new Map(requirements.map((requirement) => [requirement.id, requirement]));
  return (
    <article className="space-y-8">
      <header className="space-y-1">
        <Link
          href={`/interviews/${report.sessionId}`}
          className="text-sm text-accent-foreground hover:underline"
        >
          Back to the interview
        </Link>
        <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">
          Evaluation report: {interview.candidateName}
        </h1>
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {interview.jobTitle}. {interview.session.title}. Saved {formatDateTime(report.createdAt)}{" "}
          from ledger version {report.ledgerVersion}.
        </p>
      </header>

      <section aria-labelledby="report-summary" className="space-y-2">
        <h2 id="report-summary" className="text-lg font-semibold tracking-tight">
          Summary
        </h2>
        <p className="max-w-prose">{report.summary}</p>
        <p className="max-w-prose text-sm text-muted-foreground">
          This report does not score or recommend anyone. The hiring decision is yours.
        </p>
      </section>

      <section aria-labelledby="report-evidence" className="space-y-3">
        <h2 id="report-evidence" className="text-lg font-semibold tracking-tight">
          Evidence by requirement
        </h2>
        <ul className="divide-y rounded-lg border bg-card">
          {report.requirements.map((item) => {
            const requirement = byId.get(item.requirementId);
            return (
              <li key={item.requirementId} className="space-y-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3 className="font-medium">
                    {requirement?.label ?? "A requirement that is no longer in the job"}{" "}
                    {requirement && (
                      <span className="text-sm font-normal text-muted-foreground">
                        {requirement.importance === "REQUIRED" ? "Required" : "Preferred"}
                      </span>
                    )}
                  </h3>
                  <EvidenceStateLabel state={item.state} />
                </div>
                <EvidenceClaim claim={item} />
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="report-open" className="space-y-3">
        <h2 id="report-open" className="text-lg font-semibold tracking-tight">
          Still open
        </h2>
        {report.openQuestions.length === 0 ? (
          <p className="text-sm">Every requirement has supported evidence without a conflict.</p>
        ) : (
          <ul className="max-w-prose list-disc space-y-1.5 pl-5 text-sm">
            {report.openQuestions.map((text) => (
              <li key={text} className="[overflow-wrap:anywhere]">
                {text}
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}
