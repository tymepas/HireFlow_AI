import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  acknowledge,
  discardDraft,
  draftOwner,
  hasSent,
  isUnresolved,
  keepDraft,
  markCreated,
  markRefused,
  markSent,
  onCreated,
  readCreated,
  readDraft,
  readWarnings,
} from "@/features/jobs/create-job-draft";

const values = { title: " Engineer ", department: "", location: "", description: "Build APIs." };
const other = { ...values, title: "Designer" };
const unresolvedTitles = (who: string | null) => readWarnings(who).map(({ title }) => title);
const empty = { title: "", department: " ", location: "", description: "" };

// The module keeps its state, so every test has its own user.
let user = 0;
let owner = "";
let sameUserElsewhere = "";
let otherUser = "";
beforeEach(() => {
  user += 1;
  owner = draftOwner(`user-${user}`, "workspace-1");
  sameUserElsewhere = draftOwner(`user-${user}`, "workspace-2");
  otherUser = draftOwner(`other-${user}`, "workspace-1");
});

describe("the text of the form", () => {
  it("is only given back to the same user in the same workspace", () => {
    keepDraft(owner, values);
    expect(readDraft(owner)).toEqual({ values, warning: null });
    for (const stranger of [sameUserElsewhere, otherUser, null]) {
      expect(readDraft(stranger)).toBeNull();
    }
  });

  it("is removed when another user opens an empty form", () => {
    keepDraft(owner, values);
    keepDraft(otherUser, empty);
    expect(readDraft(owner)).toBeNull();
  });

  it("is discarded, unless it may already be a job", () => {
    keepDraft(owner, values);
    discardDraft();
    expect(readDraft(owner)).toBeNull();

    const submission = markSent(owner, values);
    discardDraft();
    expect(readDraft(owner)).toEqual({ values, warning: submission });

    // Edited text was never sent. The warning stays without it.
    keepDraft(owner, other);
    expect(readDraft(owner)).toEqual({ values: other, warning: null });
    discardDraft();
    expect(readDraft(owner)).toBeNull();
    expect(unresolvedTitles(owner)).toEqual(["Engineer"]);
  });
});

describe("an unresolved request", () => {
  it("counts from the moment it is sent", () => {
    keepDraft(owner, values);
    expect(unresolvedTitles(owner)).toEqual([]);
    markSent(owner, values);
    expect(unresolvedTitles(owner)).toEqual(["Engineer"]);
  });

  it("is only known to the same user in the same workspace", () => {
    markSent(owner, values);
    for (const stranger of [sameUserElsewhere, otherUser, null]) {
      expect(unresolvedTitles(stranger)).toEqual([]);
    }
  });

  it("outlives its text and other users' forms", () => {
    markSent(owner, values);
    keepDraft(owner, empty);
    expect(readDraft(owner)).toBeNull();
    keepDraft(otherUser, other);
    markCreated(markSent(otherUser, other));
    keepDraft(sameUserElsewhere, empty);
    expect(unresolvedTitles(owner)).toEqual(["Engineer"]);
  });

  it("ends when the server refuses it, and keeps the text for another try", () => {
    const submission = markSent(owner, values);
    // What the form does when it is opened again with this text.
    keepDraft(owner, values);
    markRefused(submission);
    expect(unresolvedTitles(owner)).toEqual([]);
    expect(readDraft(owner)).toEqual({ values, warning: null });
  });

  it("is not ended by the refusal of another request with the same text", () => {
    const first = markSent(owner, values);
    const second = markSent(owner, values);
    markRefused(second);
    expect(unresolvedTitles(owner)).toEqual(["Engineer"]);
    markRefused(first);
    expect(unresolvedTitles(owner)).toEqual([]);
  });

  it("ends with its own success, which takes its text along", () => {
    markCreated(markSent(owner, values));
    expect(unresolvedTitles(owner)).toEqual([]);
    expect(readDraft(owner)).toBeNull();
  });

  it.each([
    ["success", markCreated],
    ["refusal", markRefused],
  ])("is not ended by the %s of a later request, only by its own", (_name, settleLater) => {
    const first = markSent(owner, values);
    settleLater(markSent(owner, other));
    expect(unresolvedTitles(owner)).toEqual(["Engineer"]);
    markCreated(first);
    expect(unresolvedTitles(owner)).toEqual([]);
  });

  it("is not ended by the late success of an earlier request", () => {
    const first = markSent(owner, values);
    const second = markSent(owner, other);
    expect(unresolvedTitles(owner)).toEqual(["Engineer", "Designer"]);
    markCreated(first);
    expect(unresolvedTitles(owner)).toEqual(["Designer"]);
    expect(readDraft(owner)).toEqual({ values: other, warning: second });
  });

  it("ends with the success of a repeat, because both can only create one job", () => {
    const first = markSent(owner, values);
    const repeat = markSent(owner, values);
    expect(repeat.idempotencyKey).toBe(first.idempotencyKey);
    markCreated(repeat);
    expect(unresolvedTitles(owner)).toEqual([]);
    // A third one is a new job, and the late answer to the first says nothing about it.
    const deliberate = markSent(owner, values);
    markCreated(first);
    expect(readWarnings(owner)).toEqual([deliberate]);
  });
});

describe("a job that is known to be created", () => {
  it("is told to open forms once, and not after they have left", () => {
    const listener = vi.fn();
    const stop = onCreated(listener);
    const first = markSent(owner, values);
    const repeat = markSent(owner, values);
    expect(readCreated(owner)).toEqual([]);
    expect(readCreated(owner)).toBe(readCreated(owner));
    markCreated(first);
    // The same job, so this is not news.
    markCreated(repeat);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readCreated(owner)).toEqual([first]);
    stop();
    markCreated(markSent(owner, other));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("is not told for a refusal", () => {
    const listener = vi.fn();
    const stop = onCreated(listener);
    markRefused(markSent(owner, values));
    stop();
    expect(listener).not.toHaveBeenCalled();
    expect(readCreated(owner)).toEqual([]);
  });

  it("is only known to the same user in the same workspace", () => {
    const submission = markSent(owner, values);
    markCreated(submission);
    for (const stranger of [sameUserElsewhere, otherUser]) {
      expect(readCreated(stranger)).toEqual([]);
      expect(hasSent(submission, stranger, values)).toBe(false);
    }
    expect(readCreated(null)).toEqual([]);
    expect(hasSent(submission, owner, { ...values, title: "Engineer" })).toBe(true);
    expect(hasSent(submission, owner, other)).toBe(false);
    // Only the title is kept, as for a warning.
    expect(JSON.stringify(submission)).not.toContain(values.description);
  });

  it("takes the same text along when it was typed again, but no other text", () => {
    const first = markSent(owner, values);
    keepDraft(owner, other);
    keepDraft(owner, { ...values });
    markCreated(first);
    expect(readDraft(owner)).toBeNull();

    const second = markSent(owner, values);
    keepDraft(owner, other);
    markCreated(second);
    expect(readDraft(owner)).toEqual({ values: other, warning: null });
  });

  it("does not touch another user's draft with the same text", () => {
    const mine = markSent(owner, values);
    keepDraft(otherUser, values);
    markCreated(mine);
    expect(readDraft(otherUser)).toEqual({ values, warning: null });
  });

  it("does not end a deliberate second job with a late answer about the first", () => {
    const first = markSent(owner, values);
    markCreated(markSent(owner, values));
    const deliberate = markSent(owner, values);
    markCreated(first);
    expect(readDraft(owner)).toEqual({ values, warning: deliberate });
    expect(readCreated(owner)).toHaveLength(1);
  });
});

describe("a dismissed warning", () => {
  it("is gone, but the request stays unresolved", () => {
    const submission = markSent(owner, values);
    expect(readWarnings(owner)).toEqual([submission]);
    acknowledge(submission);
    expect(readWarnings(owner)).toEqual([]);
    expect(isUnresolved(submission)).toBe(true);
  });

  it("leaves the warnings about other requests, also for the same title", () => {
    const first = markSent(owner, values);
    const second = markSent(owner, values);
    const third = markSent(owner, other);
    expect(new Set([first.id, second.id, third.id]).size).toBe(3);
    acknowledge(second);
    const left = readWarnings(owner);
    expect(left).toHaveLength(2);
    expect(left[0]).toBe(first);
    expect(left[1]).toBe(third);
    acknowledge(first);
    expect(readWarnings(owner)).toEqual([third]);
  });

  it.each([
    ["success", markCreated],
    ["refusal", markRefused],
  ])("does not come back with a late %s, its own or another's", (_name, settle) => {
    const first = markSent(owner, values);
    const second = markSent(owner, { ...values, location: "Pune" });
    const third = markSent(owner, other);
    acknowledge(first);
    settle(third);
    expect(readWarnings(owner)).toEqual([second]);
    expect(isUnresolved(first)).toBe(true);
    settle(first);
    expect(isUnresolved(first)).toBe(false);
    expect(readWarnings(owner)).toHaveLength(1);
    expect(readWarnings(owner)[0]).toBe(second);
  });

  it("does not cover a later request with the same text", () => {
    acknowledge(markSent(owner, values));
    const again = markSent(owner, values);
    expect(readWarnings(owner)).toHaveLength(1);
    expect(readWarnings(owner)[0]).toBe(again);
  });

  it("changes nothing for another user or workspace", () => {
    const mine = markSent(owner, values);
    const elsewhere = markSent(sameUserElsewhere, values);
    const theirs = markSent(otherUser, values);
    acknowledge(mine);
    expect(readWarnings(owner)).toEqual([]);
    expect(readWarnings(sameUserElsewhere)).toEqual([elsewhere]);
    expect(readWarnings(otherUser)).toEqual([theirs]);
  });

  it("keeps the text until it is discarded", () => {
    const submission = markSent(owner, values);
    acknowledge(submission);
    expect(readDraft(owner)).toEqual({ values, warning: null });
    // No warning needs the text any more.
    discardDraft();
    expect(readDraft(owner)).toBeNull();
    expect(isUnresolved(submission)).toBe(true);
  });
});
