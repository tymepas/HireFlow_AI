"use client";

import { endpoints } from "@hireflow/shared";
import { useCallback, useState } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { useAuth } from "@/features/auth";
import { formatDateTime } from "@/lib/format";
import { useApiData } from "@/lib/use-api-data";
import { EvidenceClaim } from "./evidence-claim";
import { EvidenceStateLabel } from "./evidence-state";

/** Every version of one ledger item. `revision` makes it load again after an approval. */
function HistoryList({ evidenceItemId, revision }: { evidenceItemId: string; revision: number }) {
  const { api, state } = useAuth();
  const load = useCallback(
    () =>
      api(endpoints.getEvidenceHistory, { params: { evidenceItemId } }).then((result) => ({
        ...result,
        revision,
      })),
    [api, evidenceItemId, revision],
  );
  const history = useApiData(load);
  if (history.status === "loading") return <LoadingNote>Loading the history…</LoadingNote>;
  if (history.status === "error") {
    return <LoadError message={history.message} onRetry={history.reload} />;
  }

  const userId = state.status === "signed_in" ? state.user.id : null;
  return (
    <ol className="mt-3 space-y-4">
      {history.data.revisions.toReversed().map((entry) => (
        <li key={entry.id} className="space-y-1.5 border-l-2 pl-3">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <EvidenceStateLabel state={entry.state} />
            <span className="text-xs text-muted-foreground">
              Version {entry.revision}, {formatDateTime(entry.createdAt)}
              {entry.approvedBy &&
                `, approved by ${entry.approvedBy === userId ? "you" : "another member"}`}
            </span>
          </div>
          <EvidenceClaim claim={entry} />
        </li>
      ))}
    </ol>
  );
}

export function EvidenceHistory(props: { evidenceItemId: string; revision: number }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="w-fit cursor-pointer rounded-sm font-medium text-accent-foreground hover:underline">
        History
      </summary>
      {open && <HistoryList {...props} />}
    </details>
  );
}
