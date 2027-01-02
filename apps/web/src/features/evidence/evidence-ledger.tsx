"use client";

import {
  endpoints,
  EVIDENCE_STATE_INFO,
  EvidenceStateSchema,
  type EvidenceChangeProposal,
  type EvidenceItem,
  type EvidenceLedger as Ledger,
  type JobRequirement,
} from "@hireflow/shared";
import { useCallback, useState } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth";
import { errorMessage, useApiData } from "@/lib/use-api-data";
import { EvidenceClaim } from "./evidence-claim";
import { EvidenceHistory } from "./evidence-history";
import { EvidenceStateLabel } from "./evidence-state";
import { ProposalReview } from "./proposal-review";

interface Loaded {
  ledger: Ledger;
  proposals: EvidenceChangeProposal[];
  requirements: JobRequirement[];
  isMock: boolean;
}

/** One candidate's approved evidence for one job, with the suggestions waiting for review. */
export function EvidenceLedger({ jobId, candidateId }: { jobId: string; candidateId: string }) {
  const { api } = useAuth();
  const load = useCallback(async (): Promise<Loaded> => {
    const params = { jobId, candidateId };
    const [ledger, open, job, health] = await Promise.all([
      api(endpoints.getLedger, { params }),
      api(endpoints.listEvidenceProposals, {
        query: { ...params, reviewStatus: "proposed", limit: 100 },
      }),
      api(endpoints.getJob, { params: { jobId } }),
      api(endpoints.getHealth),
    ]);
    return {
      ledger,
      proposals: open.items,
      requirements: job.requirements,
      isMock: health.aiMode === "mock",
    };
  }, [api, jobId, candidateId]);
  const loaded = useApiData(load);

  if (loaded.status === "loading") return <LoadingNote>Loading the evidence ledger…</LoadingNote>;
  if (loaded.status === "error") return <LoadError message={loaded.message} onRetry={loaded.reload} />;
  return <LedgerView key={candidateId + jobId} loaded={loaded.data} onReload={loaded.reload} />;
}

function LedgerView({ loaded, onReload }: { loaded: Loaded; onReload: () => void }) {
  const { api } = useAuth();
  const { ledger, proposals, requirements, isMock } = loaded;
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const findEvidence = async () => {
    setPending(true);
    setNotice(null);
    try {
      const result = await api(endpoints.mapEvidence, {
        params: { jobId: ledger.jobId, candidateId: ledger.candidateId },
      });
      const count = result.proposals.length;
      setNotice({
        text: [
          count === 0
            ? "No new suggestions. Requirements marked missing are worth asking about."
            : `${count} ${count === 1 ? "suggestion is" : "suggestions are"} waiting for your review.`,
          result.discarded > 0 &&
            `${result.discarded} discarded, because a quoted passage could not be used as evidence.`,
        ]
          .filter(Boolean)
          .join(" "),
      });
      onReload();
    } catch (error) {
      setNotice({ text: errorMessage(error), isError: true });
    } finally {
      setPending(false);
    }
  };

  const items = new Map(ledger.items.map((item) => [item.requirementId, item]));
  const neverReviewed = ledger.version === 1 && proposals.length === 0;
  return (
    <section aria-labelledby="ledger-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <h2
            id="ledger-title"
            tabIndex={-1}
            className="scroll-mt-20 text-lg font-semibold tracking-tight outline-none lg:scroll-mt-8"
          >
            Evidence ledger
          </h2>
          <ul className="flex flex-wrap gap-x-5 gap-y-1">
            {EvidenceStateSchema.options.map((state) => (
              <li key={state} className="flex items-center gap-1.5">
                <EvidenceStateLabel state={state} />
                <span className="text-sm text-muted-foreground tabular-nums">
                  {ledger.items.filter((item) => item.state === state).length}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <Button
          variant={neverReviewed ? "default" : "outline"}
          disabled={pending}
          onClick={() => void findEvidence()}
        >
          {pending ? "Reading the resume…" : neverReviewed ? "Find evidence" : "Find new evidence"}
        </Button>
      </div>

      <p className="max-w-prose text-sm text-muted-foreground">
        {EVIDENCE_STATE_INFO.missing.label} means no evidence yet, not that the candidate lacks the
        ability. Suggestions change the ledger only when you approve them.
        {isMock && " Demo mode: suggestions come from simple word rules, not an AI model."}
      </p>
      {notice && (
        <p
          role={notice.isError ? "alert" : "status"}
          className={notice.isError ? "text-sm text-destructive" : "text-sm font-medium"}
        >
          {notice.text}
        </p>
      )}

      <ul className="divide-y rounded-lg border bg-card">
        {requirements.map((requirement) => {
          const item = items.get(requirement.id);
          return (
            item && (
              <LedgerItem
                key={requirement.id}
                requirement={requirement}
                item={item}
                proposals={proposals.filter((proposal) => proposal.evidenceItemId === item.id)}
                onReviewed={(error) => {
                  setNotice(error ? { text: error, isError: true } : null);
                  onReload();
                }}
              />
            )
          );
        })}
      </ul>
    </section>
  );
}

function LedgerItem({
  requirement,
  item,
  proposals,
  onReviewed,
}: {
  requirement: JobRequirement;
  item: EvidenceItem;
  proposals: EvidenceChangeProposal[];
  onReviewed: (error: string | null) => void;
}) {
  return (
    <li className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-medium">
          {requirement.label}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            {requirement.importance === "REQUIRED" ? "Required" : "Preferred"}
          </span>
        </h3>
        <EvidenceStateLabel state={item.state} />
      </div>
      <EvidenceClaim claim={item} />
      {proposals.map((proposal, index) => (
        <ProposalReview
          key={proposal.id}
          label={`Suggested change for ${requirement.label}${proposals.length > 1 ? `, ${index + 1} of ${proposals.length}` : ""}`}
          proposal={proposal}
          item={item}
          onReviewed={onReviewed}
        />
      ))}
      <EvidenceHistory evidenceItemId={item.id} revision={item.revision} />
    </li>
  );
}
