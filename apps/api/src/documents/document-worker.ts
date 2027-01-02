/**
 * Reads the text of one PDF or Word document, then exits. isolated.ts starts this
 * file as a separate process with little memory and no access to the API's
 * settings, so a hostile document can only stop this process.
 *
 * In development and tests, Node.js runs this file directly as TypeScript. Import
 * only packages and types here, never another file of this project.
 */
import { Worker } from "node:worker_threads";
import { inflateRawSync } from "node:zlib";
import type { ReaderAnswer, ReaderJob, ReaderRefusal } from "./isolated.js";

class Refused extends Error {
  readonly reason: ReaderRefusal;
  constructor(reason: ReaderRefusal) {
    super(reason);
    this.name = reason;
    this.reason = reason;
  }
}

/**
 * Stops this process when it uses too much memory in total, or when nobody stopped
 * it in time because the API is gone. It needs its own thread: the main one cannot
 * check anything while it is busy with a document.
 */
function guard({ maxTotalMegabytes, timeoutMs }: ReaderJob): void {
  const code = `
    const { workerData } = require("node:worker_threads");
    setInterval(() => {
      if (process.memoryUsage.rss() > workerData.bytes || Date.now() > workerData.until) {
        process.kill(process.pid, "SIGKILL");
      }
    }, 10);`;
  const workerData = {
    bytes: maxTotalMegabytes * 1024 * 1024,
    until: Date.now() + timeoutMs + 1_000,
  };
  new Worker(code, { eval: true, workerData }).unref();
}

async function readPdf({ bytes, maxPages, maxTextCharacters }: ReaderJob): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  let pdf;
  try {
    pdf = await getDocumentProxy(Uint8Array.from(bytes));
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") throw new Refused("ENCRYPTED");
    throw error;
  }
  if (pdf.numPages > maxPages) throw new Refused("TOO_LONG");
  const pages: string[] = [];
  let length = 0;
  // One page at a time, so that reading can stop as soon as there is too much text.
  for (let page = 1; page <= pdf.numPages; page += 1) {
    const [text = ""] = (await extractText(pdf, { pages: [page], mergePages: false })).text;
    length += lengthOf(text);
    if (length > maxTextCharacters) throw new Refused("TOO_LONG");
    // A page break inside a page would shift every later page number.
    pages.push(text.replaceAll("\f", " "));
  }
  return pages.join("\f");
}

/** Without layout spaces, which are removed later. */
const lengthOf = (text: string) => text.replace(/\s+/g, " ").trim().length;

/** All that the text needs. Images, styles, fonts and macros are never opened. */
const PARTS = [
  "[Content_Types].xml",
  "_rels/.rels",
  "word/_rels/document.xml.rels",
  "word/document.xml",
];
const MAIN_PART = "word/document.xml";

/**
 * Decompresses the needed parts. The sizes written in the archive are ignored,
 * because its author controls them: decompression itself stops at the limit.
 * Reading outside the file throws a RangeError, so a damaged archive is refused.
 */
function readParts(file: Buffer, maxBytes: number): Record<string, Buffer> {
  const directoryEnd = file.lastIndexOf("PK\x05\x06", undefined, "latin1");
  if (directoryEnd === -1) throw new Error("The archive has no directory");
  const count = file.readUInt16LE(directoryEnd + 10);
  let at = file.readUInt32LE(directoryEnd + 16);

  const parts: Record<string, Buffer> = {};
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    if (file.readUInt32LE(at) !== 0x02014b50) throw new Error("The directory is damaged");
    const method = file.readUInt16LE(at + 10);
    const packedBytes = file.readUInt32LE(at + 20);
    const nameLength = file.readUInt16LE(at + 28);
    const header = file.readUInt32LE(at + 42);
    const name = file.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
    if (!PARTS.includes(name)) continue;
    if (parts[name]) throw new Error("The archive repeats a part");

    const start = header + 30 + file.readUInt16LE(header + 26) + file.readUInt16LE(header + 28);
    if (start + packedBytes > file.length) throw new Error("The archive is cut short");
    const packed = file.subarray(start, start + packedBytes);
    if (method !== 0 && method !== 8) throw new Error("Unknown compression");
    try {
      parts[name] =
        method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: maxBytes - total + 1 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw new Refused("TOO_LONG");
      throw error;
    }
    total += parts[name].length;
    if (total > maxBytes) throw new Refused("TOO_LONG");
  }
  return parts;
}

/**
 * Elements and attributes cost far more memory than the bytes they are written
 * with, so they have their own limit. Word never writes a DOCTYPE.
 */
function checkMarkup(part: Buffer, maxMarkup: number): void {
  if (part.includes("<!DOCTYPE")) throw new Error("A DOCTYPE is not allowed");
  let markup = 0;
  for (const byte of part) if (byte === 0x3c || byte === 0x3d) markup += 1;
  if (markup > maxMarkup) throw new Refused("TOO_LONG");
}

async function readDocx({ bytes, maxXmlBytes, maxMarkup, maxTextCharacters }: ReaderJob): Promise<string> {
  const [{ strToU8, zipSync }, { default: mammoth }] = await Promise.all([import("fflate"), import("mammoth")]);
  const parts = readParts(Buffer.from(bytes), maxXmlBytes);
  if (!parts[MAIN_PART]) throw new Refused("UNSUPPORTED_TYPE");
  for (const part of Object.values(parts)) checkMarkup(part, maxMarkup);
  // Mammoth gets a new archive with only the checked parts in it.
  parts["[Content_Types].xml"] ??= Buffer.from(strToU8("<Types/>"));
  const buffer = Buffer.from(zipSync(parts, { level: 0 }));
  const text = (await mammoth.extractRawText({ buffer })).value;
  if (lengthOf(text) > maxTextCharacters) throw new Refused("TOO_LONG");
  return text;
}

const answer = (message: ReaderAnswer, done?: () => void) =>
  process.send?.(message, undefined, undefined, done);

process.once("message", (job: ReaderJob) => {
  guard(job);
  void (job.kind === "PDF" ? readPdf(job) : readDocx(job))
    .then(
      (text): ReaderAnswer => ({ kind: "TEXT", text }),
      (error: unknown): ReaderAnswer => ({
        kind: "REFUSED",
        reason: error instanceof Refused ? error.reason : "CORRUPTED",
        // The name only. The message can hold text from the document.
        detail: error instanceof Error ? error.name : "Unknown error",
      }),
    )
    .then((message) => answer(message, () => process.exit(0)));
});
// The API stopped, so nobody is waiting for the text.
process.once("disconnect", () => process.exit(0));
answer({ kind: "STARTED" });
