import type { JobValues } from "./create-job-input";
import { entryFor, forgetKey, keyFor } from "./create-job-key";

/**
 * What the form must remember after it leaves the page. All of it lives in this tab's
 * memory only and is never stored, so a reload clears it, except the idempotency keys
 * in create-job-key.ts. Everything belongs to one user in one workspace, and is only
 * given back to them.
 */
export const draftOwner = (userId: string, workspaceId: string) => `${userId}:${workspaceId}`;

/** One request to create a job. The object itself is its identity: titles can repeat. */
export interface Submission {
  /** For React only, which cannot use an object as a key. */
  readonly id: number;
  readonly owner: string;
  readonly title: string;
  /** Sent along, and shared by all requests that can only create one job between them. */
  readonly idempotencyKey: string;
  /** Tells whether other details are the same, without keeping the text. */
  readonly entry: string;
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

/** Requests that are known to have created a job, by owner, oldest first. */
const created = new Map<string, readonly Submission[]>();
const NONE: readonly Submission[] = [];
const createdListeners = new Set<() => void>();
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

/**
 * For useSyncExternalStore. A request can succeed after its form has left the page, and a
 * form that is open by then must not offer the same details again.
 */
export function onCreated(listener: () => void): () => void {
  createdListeners.add(listener);
  return () => void createdListeners.delete(listener);
}

/** The same array until another job of this owner is created. */
export const readCreated = (owner: string | null): readonly Submission[] =>
  (owner ? created.get(owner) : undefined) ?? NONE;

/** Whether this request sent these details, for the same user and workspace. */
export const hasSent = (submission: Submission, owner: string, values: JobValues) =>
  submission.entry === entryFor(owner, values);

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
  const submission = {
    id: ++lastId,
    owner,
    title: values.title.trim(),
    idempotencyKey: keyFor(owner, values),
    entry: entryFor(owner, values),
  };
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

/**
 * The server refused this request. Its text stays, for another try, and so does its key,
 * because an earlier request with the same key may have worked.
 */
export const markRefused = settle;

/** The key belongs to a job with other details, so it is of no use for these. */
export function markConflict(submission: Submission): void {
  settle(submission);
  forgetKey(submission.idempotencyKey);
}

/**
 * The server created this job, so its text is done with, also when it was typed again. So
 * are other requests with the same key: whatever happened to them, this is the only job they
 * can have created. Forms that are open are told.
 */
export function markCreated(submission: Submission): void {
  // Another request with the same key was first. Anything newer is about another job.
  if (!isUnresolved(submission)) return;
  const { owner, idempotencyKey } = submission;
  unresolved.set(
    owner,
    unresolvedFor(owner).filter((other) => other.idempotencyKey !== idempotencyKey),
  );
  forgetKey(idempotencyKey);
  if (draft?.owner === owner && hasSent(submission, owner, draft.values)) draft = null;
  created.set(owner, [...readCreated(owner), submission]);
  for (const listener of createdListeners) listener();
}
