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

function runWorker(job: ReaderJob): Promise<ReaderResult> {
  return new Promise((resolve) => {
    const child = fork(WORKER, [], {
      execArgv: [`--max-old-space-size=${job.maxHeapMegabytes}`],
      // Not the API's environment, which holds its keys. Windows needs SystemRoot.
      env: process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {},
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let started = false;
    let result: ReaderResult | undefined;
    let timer = setTimeout(() => stop("timed out"), START_TIMEOUT_MS);

    const finish = (answer: ReaderResult) => {
      if (result) return;
      result = answer;
      clearTimeout(timer);
      // Resolved by "exit", so the next document starts when this memory is free.
      if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) resolve(result);
      else child.kill("SIGKILL");
    };
    /** Without an answer, the document is to blame only if the process had started. */
    const stop = (why: string) =>
      finish(
        started
          ? { kind: "REFUSED", reason: "TOO_LONG", detail: `Reading ${why}` }
          : { kind: "UNAVAILABLE", detail: `The document reader could not start: ${why}` },
      );

    child.on("error", (error) => stop(error.message));
    child.on("exit", (code, signal) => {
      stop(`stopped (${signal ?? code})`);
      if (result) resolve(result);
    });
    child.on("message", (message: ReaderAnswer) => {
      if (message.kind !== "STARTED") return finish(message);
      started = true;
      clearTimeout(timer);
      timer = setTimeout(() => stop("timed out"), job.timeoutMs);
      child.send(job, (error) => {
        if (error) stop(error.message);
      });
    });
  });
}

let previous: Promise<unknown> = Promise.resolve();
let waiting = 0;

/**
 * Takes the text out of a PDF or Word file in a separate process, where memory and
 * time can be limited. One document is read at a time, whatever its type, so that
 * several uploads cannot add up.
 */
export async function readIsolated(
  kind: IsolatedKind,
  bytes: Uint8Array,
  limits: ReaderLimits = READER_LIMITS,
): Promise<ReaderResult> {
  // The one being read is counted too.
  if (waiting > MAX_WAITING) return { kind: "UNAVAILABLE", detail: "Too many documents are waiting" };
  waiting += 1;
  const turn = previous.then(() => runWorker({ ...limits, kind, bytes }));
  previous = turn.catch(() => undefined);
  try {
    return await turn;
  } finally {
    waiting -= 1;
  }
}
