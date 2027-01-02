import type { JobStatus as Status } from "@hireflow/shared";
import { Archive, CircleAlert, CircleCheck, Clock, FilePen, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Each status has its own icon and label, so color is never the only difference. */
const STATUS: Record<Status, { label: string; icon: LucideIcon; className: string }> = {
  DRAFT: { label: "Draft", icon: FilePen, className: "text-muted-foreground" },
  ANALYZING: { label: "Analyzing", icon: Clock, className: "text-foreground" },
  READY: { label: "Ready", icon: CircleCheck, className: "text-accent-foreground" },
  FAILED: { label: "Analysis failed", icon: CircleAlert, className: "text-destructive" },
  ARCHIVED: { label: "Archived", icon: Archive, className: "text-muted-foreground" },
};

export function JobStatus({ status }: { status: Status }) {
  const { label, icon: Icon, className } = STATUS[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium", className)}>
      <Icon aria-hidden className="size-4 shrink-0" />
      {label}
    </span>
  );
}
