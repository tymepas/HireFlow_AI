/**
 * Stands in for document-worker.ts in cancellation tests. The file's own text says
 * what to do, so that no test needs a document that is really hard to read.
 */
const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

process.once("message", (job: { bytes: Uint8Array }) => {
  const text = Buffer.from(job.bytes).toString("latin1").replace("%PDF-", "");
  // Blocks the whole process, like a document that keeps the real reader busy. It
  // cannot notice that it should stop. It ends by itself if a test forgets it.
  if (text.includes("HOLD")) {
    wait(20_000);
    process.exit(1);
  }
  if (text.includes("EXIT")) process.exit(1);
  if (text.includes("SLOW")) wait(400);
  process.send?.({ kind: "TEXT", text }, undefined, undefined, () => process.exit(0));
});
process.send?.({ kind: "STARTED" });
