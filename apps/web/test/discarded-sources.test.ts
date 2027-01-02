import type { DiscardedSource, JobAnalysisResponse } from "@hireflow/shared";
import { jobDetailFixture } from "@hireflow/shared/fixtures";
import { describe, expect, it } from "vitest";
import { discardedIn, isPartlyKept, markSources } from "@/features/jobs/discarded-sources";

const text = "Rust\nNo PHP\nNo Java at all";
const source = (excerpt: string, start = text.indexOf(excerpt), truncated = false): DiscardedSource => ({
  excerpt,
  start,
  truncated,
});

describe("discardedIn", () => {
  const answer: JobAnalysisResponse = {
    ...jobDetailFixture,
    discarded: 2,
    discardedSources: [source("No PHP")],
  };

  it("returns the count and the passages for the job as the analysis left it", () => {
    const expected = { count: 2, sources: answer.discardedSources };
    expect(discardedIn(answer, answer)).toEqual(expected);
    // Approved or read again, it is still the same list.
    const { job, requirements } = jobDetailFixture;
    expect(discardedIn(answer, { job: { ...job, status: "READY" }, requirements })).toEqual(expected);
  });

  it("returns nothing when nothing was discarded", () => {
    expect(discardedIn({ ...answer, discarded: 0, discardedSources: [] }, answer)).toBeNull();
  });

  it("returns nothing for another description or another list", () => {
    const { job, requirements } = jobDetailFixture;
    expect(discardedIn(answer, { job: { ...job, description: "New" }, requirements })).toBeNull();
    expect(discardedIn(answer, { job, requirements: requirements.slice(1) })).toBeNull();
  });
});

describe("isPartlyKept", () => {
  const [requirement] = jobDetailFixture.requirements;
  const requirements = requirement ? [{ ...requirement, sourceExcerpt: "No Java at all" }] : [];

  it("is true only for the same passage, or for a part of it that was cut", () => {
    expect(isPartlyKept(source("No Java at all"), { requirements })).toBe(true);
    expect(isPartlyKept(source("No Java"), { requirements })).toBe(false);
    expect(isPartlyKept(source("No Java", 12, true), { requirements })).toBe(true);
    expect(isPartlyKept(source("No PHP"), { requirements })).toBe(false);
  });
});

describe("markSources", () => {
  const marked = (...sources: DiscardedSource[]) => {
    const { segments, markOf } = markSources(text, sources);
    // Nothing is lost or repeated.
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    return { marks: segments.filter(({ mark }) => mark !== null).map((segment) => segment.text), markOf };
  };

  it("leaves a description without sources whole", () => {
    expect(markSources(text, [])).toEqual({ segments: [{ text, mark: null }], markOf: [] });
  });

  it("marks each passage, in any order", () => {
    expect(marked(source("No Java at all"), source("Rust"))).toEqual({
      marks: ["Rust", "No Java at all"],
      markOf: [1, 0],
    });
  });

  it("joins passages that overlap", () => {
    expect(marked(source("No Java"), source("Java at all"), source("Java"))).toEqual({
      marks: ["No Java at all"],
      markOf: [0, 0, 0],
    });
  });

  it("does not mark a passage that is somewhere else", () => {
    expect(marked(source("No PHP", 0), source("Rust"))).toEqual({ marks: ["Rust"], markOf: [null, 0] });
  });
});
