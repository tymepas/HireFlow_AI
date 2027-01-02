import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

/** One budget for PDF and Word files. See docs/upload-limits.md before changing it. */
export const READER_LIMITS = {
  /** PDF only. */
  maxPages: 30,
  /** Far more than any resume needs, and it bounds the cost of each AI request. */
  maxTextCharacters: 60_000,
  /** Word only: all opened parts together, measured while they are decompressed. */
  maxXmlBytes: 4 * 1024 * 1024,
  /** Word only: tags and attributes in one part. A resume has a few thousand. */
  maxMarkup: 100_000,
  /** JavaScript objects only. Buffers are not part of it, so there is also a total. */
  maxHeapMegabytes: 128,
  /** The whole process, checked every few milliseconds by the process itself. */
  maxTotalMegabytes: 300,
  /** Then the process is killed. */
  timeoutMs: 10_000,
};
type ReaderLimits = typeof READER_LIMITS;
/** More than this means that the server has a problem, not the document. */
const START_TIMEOUT_MS = 20_000;
/**
 * Documents waiting for the one being read. Each upload request has at most one
 * here, because it handles its files in turn.
 */
const MAX_WAITING = 8;

export type IsolatedKind = "PDF" | "DOCX";
export interface ReaderJob extends ReaderLimits {
  kind: IsolatedKind;
  bytes: Uint8Array;
}
export type ReaderRefusal = "TOO_LONG" | "UNSUPPORTED_TYPE" | "CORRUPTED" | "ENCRYPTED";
export type ReaderAnswer =
  | { kind: "STARTED" }
  | { kind: "TEXT"; text: string }
  | { kind: "REFUSED"; reason: ReaderRefusal; detail: string };
export type ReaderResult =
  | Exclude<ReaderAnswer, { kind: "STARTED" }>
  /** The server could not read it now. The document is not to blame. */
  | { kind: "UNAVAILABLE"; detail: string };

// The compiled API has a .js file here. Node.js runs the .ts file as it is.
const WORKER = fileURLToPath(
  new URL(
    import.meta.url.endsWith(".ts") ? "./document-worker.ts" : "./document-worker.js",
    import.meta.url,
  ),
);

/** Settles only after the process has ended, so that two can never run at once. */
function runWorker(job: ReaderJob, signal?: AbortSignal): Promise<ReaderResult> {
  return new Promise((resolve, reject) => {
    const child = fork(WORKER, [], {
      execArgv: [`--max-old-space-size=${job.maxHeapMegabytes}`],
      // Not the API's environment, which holds its keys. Windows needs SystemRoot.
      env: process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {},
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let started = false;
    /** The first outcome wins. Whatever happens while the process ends is ignored. */
    let settle: (() => void) | undefined;
    let timer = setTimeout(() => stop("timed out"), START_TIMEOUT_MS);

    const finish = (outcome: () => void) => {
      if (settle) return;
      settle = outcome;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      // Settled by "exit", so the next document starts when this memory is free.
      if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) settle();
      else child.kill("SIGKILL");
    };
    const cancel = () => finish(() => reject(signal?.reason));
    /** Without an answer, the document is to blame only if the process had started. */
    const stop = (why: string) =>
      finish(() =>
        resolve(
          started
            ? { kind: "REFUSED", reason: "TOO_LONG", detail: `Reading ${why}` }
            : { kind: "UNAVAILABLE", detail: `The document reader could not start: ${why}` },
        ),
      );
    signal?.addEventListener("abort", cancel, { once: true });

    child.on("error", (error) => stop(error.message));
    child.on("exit", (code, killedBy) => {
      stop(`stopped (${killedBy ?? code})`);
      // Settling twice does nothing, when stop() already did it.
      settle?.();
    });
    child.on("message", (message: ReaderAnswer) => {
      if (settle) return;
      if (message.kind !== "STARTED") return finish(() => resolve(message));
      started = true;
      clearTimeout(timer);
      timer = setTimeout(() => stop("timed out"), job.timeoutMs);
      child.send(job, (error) => {
        if (error) stop(error.message);
      });
    });
  });
}

let isReading = false;
/** Each entry starts the reading of one waiting document. */
const queue: (() => void)[] = [];

/** Resolves when it is this document's turn. An aborted document leaves the queue at once. */
function waitForTurn(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener("abort", leave);
      resolve();
    };
    const leave = () => {
      queue.splice(queue.indexOf(start), 1);
      reject(signal?.reason);
    };
    queue.push(start);
    signal?.addEventListener("abort", leave, { once: true });
  });
}

/**
 * Takes the text out of a PDF or Word file in a separate process, where memory and
 * time can be limited. One document is read at a time, whatever its type, so that
 * several uploads cannot add up. Aborting the signal stops the process or gives up
 * the place in the queue, and then throws the signal's reason.
 */
export async function readIsolated(
  kind: IsolatedKind,
  bytes: Uint8Array,
  { limits = READER_LIMITS, signal }: { limits?: ReaderLimits; signal?: AbortSignal | undefined } = {},
): Promise<ReaderResult> {
  signal?.throwIfAborted();
  if (!isReading) isReading = true;
  else if (queue.length < MAX_WAITING) await waitForTurn(signal);
  else return { kind: "UNAVAILABLE", detail: "Too many documents are waiting" };

  try {
    // It can be aborted in the moment between its turn and its start.
    signal?.throwIfAborted();
    return await runWorker({ ...limits, kind, bytes }, signal);
  } finally {
    // The turn goes straight to the next one. Nobody can slip in between.
    const next = queue.shift();
    if (next) next();
    else isReading = false;
  }
}
