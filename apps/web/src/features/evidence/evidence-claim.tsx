import type { EvidenceChangeProposal, SourcePassage } from "@hireflow/shared";
import { TriangleAlert } from "lucide-react";

const describe = (source: SourcePassage) =>
  source.sourceType === "interview_note"
    ? "Interview note"
    : ["Resume", source.page && `page ${source.page}`, source.section].filter(Boolean).join(", ");

/** The exact passages behind a claim. The API has checked each one against its source. */
export function SourceList({ sources, open = false }: { sources: SourcePassage[]; open?: boolean }) {
  if (sources.length === 0) return null;
  return (
    <details open={open} className="group text-sm">
      <summary className="w-fit cursor-pointer rounded-sm font-medium text-accent-foreground hover:underline">
        {sources.length === 1 ? "1 source passage" : `${sources.length} source passages`}
      </summary>
      <ul className="mt-2 space-y-3">
        {sources.map((source, index) => (
          <li key={index} className="border-l-2 border-accent-border pl-3">
            <blockquote className="font-serif leading-relaxed [overflow-wrap:anywhere]">
              <mark className="bg-source-highlight text-inherit">{source.passage}</mark>
            </blockquote>
            {/* Not muted-foreground: too faint on the tinted background of a suggestion. */}
            <p className="mt-1 text-xs text-foreground/80">{describe(source)}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}

type Claim = Pick<
  EvidenceChangeProposal["proposed"],
  "summary" | "hasConflict" | "conflictExplanation" | "sources"
>;

export function EvidenceClaim({ claim, showSources }: { claim: Claim; showSources?: boolean }) {
  return (
    <div className="space-y-2">
      <p className="max-w-prose text-sm">{claim.summary}</p>
      {claim.hasConflict && (
        <p className="flex max-w-prose items-start gap-2 text-sm text-warning-foreground">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            <span className="font-medium">Sources disagree.</span> {claim.conflictExplanation}
          </span>
        </p>
      )}
      <SourceList sources={claim.sources} open={showSources} />
    </div>
  );
}
