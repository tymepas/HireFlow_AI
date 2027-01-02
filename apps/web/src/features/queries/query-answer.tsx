import type {
  CandidateFinding,
  CandidateQueryOutcome,
  CandidateQueryResponse,
  FindingBasis,
} from "@hireflow/shared";
import Link from "next/link";
import { SourceList } from "@/features/evidence/evidence-claim";
import { EvidenceStateLabel } from "@/features/evidence/evidence-state";
import { cn } from "@/lib/utils";

const BASIS: Record<FindingBasis, { label: string; className: string }> = {
  APPROVED_LEDGER: {
    label: "Approved evidence",
    className: "border-accent-border bg-accent text-accent-foreground",
  },
  RESUME: { label: "Resume says, not reviewed", className: "bg-card text-foreground" },
  NOT_READ: {
    label: "Resume not read",
    className: "border-dashed bg-card text-muted-foreground",
  },
};

const HEADING: Record<CandidateQueryOutcome, string> = {
  ANSWERED: "Answer",
  NO_MATCHES: "Nothing found",
  NOT_UNDERSTOOD: "Try asking differently",
  DECLINED: "HireFlow does not answer this",
};

function Finding({ finding }: { finding: CandidateFinding }) {
  const basis =
    // A person approves evidence. An item without any has had nothing to approve.
    finding.basis === "APPROVED_LEDGER" && finding.state === "missing"
      ? { label: "Evidence ledger", className: "bg-card text-muted-foreground" }
      : BASIS[finding.basis];
  return (
    <li className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className={cn("rounded-md border px-2 py-0.5 text-xs font-medium", basis.className)}>
          {basis.label}
        </span>
        {finding.requirement && (
          <span className="text-sm font-medium">{finding.requirement.label}</span>
        )}
        {finding.state && <EvidenceStateLabel state={finding.state} />}
      </div>
      <p className={cn("max-w-prose text-sm", finding.hasConflict && "text-warning-foreground")}>
        {finding.text}
      </p>
      <SourceList sources={finding.sources} />
    </li>
  );
}

/** One answer. Everything in it comes from stored evidence, with its source. */
export function QueryAnswer({
  question,
  jobId,
  response,
  onAsk,
}: {
  question: string;
  jobId: string | null;
  response: CandidateQueryResponse;
  onAsk: (question: string) => void;
}) {
  const { matches, limitations, suggestedQuestions } = response;
  return (
    <section aria-labelledby="answer-title" className="space-y-4">
      <div className="space-y-1" role="status">
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{question}</p>
        <h2 id="answer-title" className="text-lg font-semibold tracking-tight">
          {HEADING[response.outcome]}
        </h2>
        <p className="max-w-prose">{response.answer}</p>
      </div>

      {matches.length > 0 && (
        <>
          <ul className="divide-y rounded-lg border bg-card">
            {matches.map((match) => {
              const linkedJob = jobId ?? match.findings[0]?.requirement?.jobId;
              return (
                <li key={match.candidateId} className="space-y-3 p-4 sm:p-5">
                  <h3 className="font-medium">
                    <Link
                      href={`/candidates/${match.candidateId}${linkedJob ? `?job=${linkedJob}` : ""}`}
                      className="text-accent-foreground [overflow-wrap:anywhere] hover:underline"
                    >
                      {match.displayName}
                    </Link>
                  </h3>
                  <ul className="space-y-4">
                    {match.findings.map((finding, index) => (
                      <Finding key={index} finding={finding} />
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-muted-foreground">
            Listed alphabetically. The order is not a ranking.
          </p>
        </>
      )}

      {limitations.length > 0 && (
        <div className="space-y-1.5 text-sm">
          <h3 className="font-medium">What this does not tell you</h3>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {limitations.map((limitation) => (
              <li key={limitation} className="max-w-prose">
                {limitation}
              </li>
            ))}
          </ul>
        </div>
      )}
      {suggestedQuestions.length > 0 && (
        <QuestionButtons
          title="You could ask"
          questions={suggestedQuestions}
          onAsk={onAsk}
        />
      )}
    </section>
  );
}

export function QuestionButtons({
  title,
  level: Heading = "h3",
  questions,
  disabled,
  onAsk,
}: {
  title: string;
  /** Must follow the heading above it on the page. */
  level?: "h2" | "h3";
  questions: string[];
  disabled?: boolean;
  onAsk: (question: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Heading className="text-sm font-medium">{title}</Heading>
      <ul className="flex flex-wrap gap-2">
        {questions.map((question) => (
          <li key={question}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onAsk(question)}
              className="rounded-md border bg-card px-3 py-1.5 text-left text-sm text-accent-foreground outline-none hover:bg-row-selected focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
            >
              {question}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
