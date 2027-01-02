import { cn } from "@/lib/utils";

/** A placeholder in the shape of content that is loading. Say what is loading in text too. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("animate-pulse rounded-md bg-border motion-reduce:animate-none", className)}
    />
  );
}
