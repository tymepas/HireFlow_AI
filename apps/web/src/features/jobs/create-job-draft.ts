import type { JobValues } from "./create-job-input";

/**
 * What the form must remember after it leaves the page. All of it lives in this tab's
 * memory only and is never stored, so a reload clears it. Everything belongs to one
 * user in one workspace, and is only given back to them.
 */
export const draftOwner = (userId: string, workspaceId: string) => `${userId}:${workspaceId}`;

/** One request to create a job. The object itself is its identity: titles can repeat. */
export interface Submission {
  /** For React only, which cannot use an object as a key. */
  readonly id: number;
  readonly owner: string;
  readonly title: string;
}

/** Text that is not a job yet. One at a time, so another user's form replaces it. */
let draft: {
  owner: string;
  values: JobValues;
  /** The request that sent exactly this text. */
  sent: Submission | null;
} | null = null;

/**
 * Requests that may have created a job, by owner, oldest first. They are kept apart
 * from the text, because the job may exist even after its text is gone.
 */
const unresolved = new Map<string, readonly Submission[]>();

/**
 * Requests whose warning the user has dismissed. That is not an outcome: nobody knows
 * yet whether the job exists, so they stay unresolved.
 */
const acknowledged = new WeakSet<Submission>();
let lastId = 0;

const unresolvedFor = (owner: string) => unresolved.get(owner) ?? [];

/** Whether the job may exist although nobody confirmed it, also after a dismissal. */
export const isUnresolved = (submission: Submission) =>
  unresolvedFor(submission.owner).includes(submission);

const needsWarning = (submission: Submission) =>
  isUnresolved(submission) && !acknowledged.has(submission);

/** The requests to warn about: unresolved, and not dismissed by the user. */
export const readWarnings = (owner: string | null): readonly Submission[] =>
  owner ? unresolvedFor(owner).filter(needsWarning) : [];

/** The user accepts not knowing what happened to this one request. */
export function acknowledge(submission: Submission): void {
  acknowledged.add(submission);
}

/** `warning`: the request that sent exactly this text, if the user must be warned about it. */
export const readDraft = (
  owner: string | null,
): { values: JobValues; warning: Submission | null } | null =>
  draft && draft.owner === owner
    ? { values: draft.values, warning: draft.sent && needsWarning(draft.sent) ? draft.sent : null }
    : null;

/** Replaces any earlier text, including another user's. */
export function keepDraft(owner: string, values: JobValues): void {
  // Still the text that was sent.
  if (draft?.owner === owner && draft.values === values) return;
  const empty = Object.values(values).every((value) => value.trim() === "");
  draft = empty ? null : { owner, values, sent: null };
}

/**
 * For Cancel and Create Job. Keeps text that the user is being warned about, so that
 * the next form shows which job the warning means.
 */
export function discardDraft(): void {
  if (!draft?.sent || !needsWarning(draft.sent)) draft = null;
}

/**
 * Call this before sending. The form can disappear while the request runs, and the
 * next one must know that the job may already exist.
 */
export function markSent(owner: string, values: JobValues): Submission {
  const submission = { id: ++lastId, owner, title: values.title.trim() };
  draft = { owner, values, sent: submission };
  unresolved.set(owner, [...unresolvedFor(owner), submission]);
  return submission;
}

/** The outcome of one request is known. That says nothing about any other request. */
function settle(submission: Submission): void {
  const { owner } = submission;
  unresolved.set(
    owner,
    unresolvedFor(owner).filter((other) => other !== submission),
  );
}

/** The server refused this request. Its text stays, for another try. */
export const markRefused = settle;

/** The server created this job, so its text is done with. */
export function markCreated(submission: Submission): void {
  settle(submission);
  if (draft?.sent === submission) draft = null;
}
