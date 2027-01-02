import { EVIDENCE_STATE_INFO, type EvidenceState } from "@hireflow/shared";
import { cn } from "@/lib/utils";

/** Filled, half, striped or hollow, so the state never depends on color alone. */
const MARKER: Record<EvidenceState, string> = {
  supported: "border-evidence-supported bg-evidence-supported",
  partial:
    "border-evidence-partial bg-[linear-gradient(90deg,var(--evidence-partial)_50%,var(--evidence-partial-soft)_50%)]",
  unclear:
    "border-evidence-unclear bg-[repeating-linear-gradient(45deg,var(--evidence-unclear)_0_2px,var(--evidence-unclear-soft)_2px_4px)]",
  missing: "border-dashed border-evidence-missing bg-transparent",
};

export function EvidenceStateLabel({ state }: { state: EvidenceState }) {
  const { label, meaning } = EVIDENCE_STATE_INFO[state];
  return (
    <span className="inline-flex items-center gap-2 text-sm font-medium" title={meaning}>
      <span aria-hidden className={cn("size-3 shrink-0 rounded-[3px] border", MARKER[state])} />
      {label}
    </span>
  );
}
