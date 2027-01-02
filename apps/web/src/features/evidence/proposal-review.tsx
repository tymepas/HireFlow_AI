"use client";

import {
  endpoints,
  isProposalStale,
  type EvidenceChangeProposal,
  type EvidenceItem,
} from "@hireflow/shared";
import { ArrowRight } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth";
import { errorMessage } from "@/lib/use-api-data";
import { EvidenceClaim } from "./evidence-claim";
import { EvidenceStateLabel } from "./evidence-state";

/** A suggested change next to what it would replace. Nothing changes until it is approved. */
export function ProposalReview({
  label,
  proposal,
  item,
  onReviewed,
}: {
  /** Names the card for screen readers. Must be unique on the page. */
  label: string;
  proposal: EvidenceChangeProposal;
  item: EvidenceItem;
  /**
   * Called after every attempt. An error usually means that someone else got there
   * first, and then this card disappears, so the ledger shows the message.
   */
  onReviewed: (error: string | null) => void;
}) {
  const { api } = useAuth();
  const noteId = useId();
  const [pending, setPending] = useState(false);
  const [explanation, setExplanation] = useState("");
  const stale = isProposalStale(proposal, item);

  const review = async (approve: boolean) => {
    const options = {
      params: { proposalId: proposal.id },
      body: { explanation: explanation.trim() || null },
    };
    setPending(true);
    let failure: string | null = null;
    try {
      if (approve) await api(endpoints.approveEvidenceProposal, options);
      else await api(endpoints.rejectEvidenceProposal, options);
    } catch (error) {
      failure = errorMessage(error);
    }
    setPending(false);
    onReviewed(failure);
  };

  return (
    <section
      aria-label={label}
      className="space-y-3 rounded-md border border-accent-border bg-row-selected p-4"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h4 className="text-sm font-semibold">Suggested change</h4>
        <span className="flex items-center gap-2">
          <EvidenceStateLabel state={proposal.existingState} />
          <ArrowRight aria-label="to" className="size-4 text-muted-foreground" />
          <EvidenceStateLabel state={proposal.proposed.state} />
        </span>
      </div>
      <EvidenceClaim claim={proposal.proposed} showSources />

      {stale && (
        <p className="text-sm text-warning-foreground">
          The approved evidence changed after this was suggested, so it can only be rejected.
        </p>
      )}
      <div className="max-w-md space-y-1.5">
        <Label htmlFor={noteId}>Reason for your decision (optional)</Label>
        <Input
          id={noteId}
          value={explanation}
          maxLength={1000}
          onChange={(event) => setExplanation(event.target.value)}
          className="bg-card"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={pending || stale} onClick={() => void review(true)}>
          Approve
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void review(false)}>
          Reject
        </Button>
      </div>
    </section>
  );
}
