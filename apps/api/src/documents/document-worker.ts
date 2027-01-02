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

interface ObjectRef {
  num: number;
  gen: number;
}
interface PageTree {
  /** Walks the real tree, one entry per page. A page that cannot be read is an Error. */
  getAllPageDicts: () => Promise<Map<number, [unknown, ObjectRef | null]>>;
}

/**
 * Lists the pages that are really in the page tree, in order. `numPages` is only the number
 * that the file's author wrote down, and pages beyond it would be left out silently.
 *
 * pdf.js can walk the tree itself, but does so only when the number is too high, and
 * offers no way to ask for it. It calls its own document catalog through apply(), so
 * the catalog is picked up there, for one harmless question. This process reads one
 * file and exits, so nothing else is affected. Using the parser that also reads the
 * pages means that both see the same tree, compressed or encrypted. If an update of
 * pdf.js changes this, every PDF is refused and the tests fail, instead of a page
 * going missing.
 */
async function listPages(pdf: {
  getPageIndex: (ref: ObjectRef) => Promise<number>;
}): Promise<(ObjectRef | null)[]> {
  let tree: PageTree | undefined;
  const prototype = Function.prototype as { apply: unknown };
  const { apply } = prototype;
  prototype.apply = function (this: () => unknown, self: unknown, args?: unknown[]) {
    if (typeof (self as Partial<PageTree> | undefined)?.getAllPageDicts === "function") {
      tree = self as PageTree;
    }
    return Reflect.apply(this, self, args ?? []) as unknown;
  };
  try {
    // The answer does not matter, and there may be no such page.
    await pdf.getPageIndex({ num: 1, gen: 0 }).catch(() => undefined);
  } finally {
    prototype.apply = apply;
  }
  if (!tree) throw new Error("The page tree cannot be checked");
  const pages = [...(await tree.getAllPageDicts()).values()];
  if (pages.some(([page]) => page instanceof Error)) throw new Error("The page tree is damaged");
  return pages.map(([, ref]) => ref);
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
  const realPages = await listPages(pdf);
  if (realPages.length > maxPages) throw new Refused("TOO_LONG");
  // Reading only the declared pages would look like a complete resume.
  if (realPages.length !== pdf.numPages) throw new Error("The page count is wrong");
  // The total can be right while the counts inside the tree are wrong. Then one page
  // would be read twice and another one not at all.
  if (realPages.length > 1) {
    for (const [index, real] of realPages.entries()) {
      const { ref } = await pdf.getPage(index + 1);
      if (!real || ref?.num !== real.num || ref.gen !== real.gen) throw new Error("The page tree is inconsistent");
    }
  }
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
