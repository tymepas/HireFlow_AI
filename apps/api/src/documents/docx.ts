import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

/** See docs/architecture.md before changing any of these. */
export const DOCX_LIMITS = {
  /** All opened parts together, measured while they are decompressed. */
  maxXmlBytes: 4 * 1024 * 1024,
  /** Tags and attributes in one part. A resume of several pages has a few thousand. */
  maxMarkup: 100_000,
  /** JavaScript memory of the separate process. */
  maxHeapMegabytes: 128,
  /** Then the separate process is killed. */
  timeoutMs: 10_000,
};
/** More than this means that the server has a problem, not the document. */
const START_TIMEOUT_MS = 20_000;

export interface DocxJob {
  bytes: Uint8Array;
  maxXmlBytes: number;
  maxMarkup: number;
}
export type DocxRefusal = "TOO_LONG" | "UNSUPPORTED_TYPE" | "CORRUPTED";
export type DocxAnswer =
  | { kind: "STARTED" }
  | { kind: "TEXT"; text: string }
  | { kind: "REFUSED"; reason: DocxRefusal; detail: string };
export type DocxResult = Exclude<DocxAnswer, { kind: "STARTED" }>;

// The compiled API has a .js file here. Node.js runs the .ts file as it is.
const WORKER = fileURLToPath(
  new URL(import.meta.url.endsWith(".ts") ? "./docx-worker.ts" : "./docx-worker.js", import.meta.url),
);

function runWorker(bytes: Uint8Array, limits: typeof DOCX_LIMITS): Promise<DocxResult> {
  return new Promise((resolve, reject) => {
    const child = fork(WORKER, [], {
      execArgv: [`--max-old-space-size=${limits.maxHeapMegabytes}`],
      // Not the API's environment, which holds its keys. Windows needs SystemRoot.
      env: process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {},
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let started = false;
    let timer = setTimeout(() => stop("timed out"), START_TIMEOUT_MS);

    const finish = (settle: () => void) => {
      clearTimeout(timer);
      child.kill("SIGKILL");
      settle();
    };
    /** Without an answer, the document is to blame only if the process had started. */
    const stop = (why: string) =>
      finish(() =>
        started
          ? resolve({ kind: "REFUSED", reason: "TOO_LONG", detail: `Extraction ${why}` })
          : reject(new Error(`The Word document reader could not start: ${why}`)),
      );

    child.on("error", (error) => stop(error.message));
    child.on("exit", (code, signal) => stop(`stopped (${signal ?? code})`));
    child.on("message", (message: DocxAnswer) => {
      if (message.kind !== "STARTED") return finish(() => resolve(message));
      started = true;
      clearTimeout(timer);
      timer = setTimeout(() => stop("timed out"), limits.timeoutMs);
      const { maxXmlBytes, maxMarkup } = limits;
      child.send({ bytes, maxXmlBytes, maxMarkup } satisfies DocxJob, (error) => {
        if (error) stop(error.message);
      });
    });
  });
}

let previous: Promise<unknown> = Promise.resolve();

/**
 * Extracts text in a separate process, where memory and time can be limited. One
 * document is read at a time, so that several uploads cannot add up.
 */
export function readDocxText(bytes: Uint8Array, limits = DOCX_LIMITS): Promise<DocxResult> {
  const result = previous.then(() => runWorker(bytes, limits));
  previous = result.catch(() => undefined);
  return result;
}
