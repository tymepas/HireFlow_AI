import { IdSchema } from "@hireflow/shared";
import { JOB_FIELDS, type JobValues } from "./create-job-input";

/**
 * The idempotency keys of requests to create a job that are not known to have succeeded.
 * Sending the same details again uses the same key, and then the API answers with the job
 * it already created instead of adding another one.
 *
 * They are also in this tab's session storage, so that a reload does not turn a repeat into
 * a second job. Only a short checksum of the details is stored with a key, never the text.
 */
const STORAGE_KEY = "hireflow.create-job-keys";

/** By owner and checksum. Null until the first use, because the server has no storage. */
let keys: Map<string, string> | null = null;

function load(): Map<string, string> {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}");
    return new Map(
      Object.entries(stored as object).flatMap(([entry, key]) => {
        const valid = IdSchema.safeParse(key);
        return valid.success ? [[entry, valid.data] as const] : [];
      }),
    );
  } catch {
    // Storage can be blocked or damaged. Keys made from now on last at least until a reload.
    return new Map();
  }
}

function save(current: Map<string, string>): void {
  try {
    if (current.size === 0) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(current)));
  } catch {
    // See load().
  }
}

/** FNV-1a. If two jobs ever share one, the API refuses the second instead of losing it. */
function checksum(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return `${(hash >>> 0).toString(16)}-${text.length}`;
}

/** A random version 4 UUID. `crypto.randomUUID` is missing on pages without HTTPS. */
function newKey(): string {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte, index) => {
    const value = index === 6 ? (byte & 0x0f) | 0x40 : index === 8 ? (byte & 0x3f) | 0x80 : byte;
    return value.toString(16).padStart(2, "0");
  }).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** Details that the API would save as the same job have the same entry. Holds no text. */
export const entryFor = (owner: string, values: JobValues) =>
  `${owner}:${checksum(JSON.stringify(JOB_FIELDS.map((field) => values[field].trim())))}`;

/** The key for a request with these details: that of an earlier one, or a new one. */
export function keyFor(owner: string, values: JobValues): string {
  keys ??= load();
  const entry = entryFor(owner, values);
  const key = keys.get(entry) ?? newKey();
  keys.set(entry, key);
  save(keys);
  return key;
}

/** The job exists, so the same details now mean another job. Other keys stay. */
export function forgetKey(key: string): void {
  keys ??= load();
  for (const [entry, known] of keys) if (known === key) keys.delete(entry);
  save(keys);
}
