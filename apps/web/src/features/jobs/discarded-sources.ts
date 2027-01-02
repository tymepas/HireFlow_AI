import type { DiscardedSource, JobAnalysisResponse, JobDetail } from "@hireflow/shared";
import { hasNewRequirements } from "./analyze-job";

export interface Discarded {
  /** How many suggestions were discarded. Not how many passages there are. */
  count: number;
  sources: DiscardedSource[];
}

/**
 * What an analysis discarded, or null when that was nothing. Also null once the job shows
 * another description or other requirements than that analysis left.
 */
export function discardedIn(answer: JobAnalysisResponse, shown: JobDetail): Discarded | null {
  if (answer.discarded === 0) return null;
  if (answer.job.description !== shown.job.description || hasNewRequirements(answer, shown)) return null;
  return { count: answer.discarded, sources: answer.discardedSources };
}

/** Whether a requirement that was kept quotes the same passage. */
export const isPartlyKept = (
  { excerpt, truncated }: DiscardedSource,
  { requirements }: Pick<JobDetail, "requirements">,
) =>
  requirements.some(({ sourceExcerpt }) =>
    truncated ? sourceExcerpt.includes(excerpt) : sourceExcerpt === excerpt,
  );

export interface Segment {
  text: string;
  /** The number of the marked passage, or null for the text around them. */
  mark: number | null;
}

/**
 * Splits a description so that each discarded passage can be marked in it. `markOf` gives the
 * mark for each source, in their order, or null for one that is not where it should be.
 * Passages that overlap share a mark.
 */
export function markSources(
  description: string,
  sources: readonly DiscardedSource[],
): { segments: Segment[]; markOf: (number | null)[] } {
  const markOf: (number | null)[] = sources.map(() => null);
  const marks: { start: number; end: number }[] = [];
  const placed = sources
    .map(({ start, excerpt }, index) => ({ start, end: start + excerpt.length, excerpt, index }))
    .filter(({ start, end, excerpt }) => description.slice(start, end) === excerpt)
    .sort((a, b) => a.start - b.start);
  for (const { start, end, index } of placed) {
    const last = marks.at(-1);
    if (last && start < last.end) last.end = Math.max(last.end, end);
    else marks.push({ start, end });
    markOf[index] = marks.length - 1;
  }

  const segments: Segment[] = [];
  let at = 0;
  for (const [mark, { start, end }] of marks.entries()) {
    if (start > at) segments.push({ text: description.slice(at, start), mark: null });
    segments.push({ text: description.slice(start, end), mark });
    at = end;
  }
  if (at < description.length) segments.push({ text: description.slice(at), mark: null });
  return { segments, markOf };
}
