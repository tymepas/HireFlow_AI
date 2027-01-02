import type { ResumeRejection, SourceDocument } from "@hireflow/shared";
import { unzipSync, zipSync, type Unzipped } from "fflate";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

export type DocumentMimeType = SourceDocument["mimeType"];
export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const MAX_PAGES = 30;
/** Far more than any resume needs, and it bounds the cost of each AI request. */
const MAX_TEXT_CHARACTERS = 60_000;
/** Limit for a DOCX once decompressed, so a tiny file cannot expand without end. */
const MAX_DOCX_BYTES = 20 * 1024 * 1024;
/** Separates PDF pages in the stored text. See locate.ts. */
export const PAGE_BREAK = "\f";

/** The file cannot be used. `reason` is safe to show to the person who uploaded it. */
export class DocumentRejectedError extends Error {
  constructor(
    readonly reason: ResumeRejection,
    options?: ErrorOptions,
  ) {
    super(`Document rejected: ${reason}`, options);
    this.name = "DocumentRejectedError";
  }
}

const startsWith = (bytes: Uint8Array, signature: number[]) =>
  signature.every((byte, index) => bytes[index] === byte);

const isPdf = (bytes: Uint8Array) =>
  Buffer.from(bytes.subarray(0, 1024)).toString("latin1").includes("%PDF-");
const isZip = (bytes: Uint8Array) => startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
/** Password-protected Office files and old .doc files share this container. */
const isOfficeContainer = (bytes: Uint8Array) =>
  startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const TYPE_BY_EXTENSION: Record<string, DocumentMimeType> = {
  pdf: "application/pdf",
  docx: DOCX_MIME_TYPE,
  txt: "text/plain",
};

/**
 * Checks that the file's contents match its name. The type a browser declares is
 * ignored, because the sender controls it.
 */
function detectType(fileName: string, bytes: Uint8Array): DocumentMimeType {
  const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? "";
  if (isOfficeContainer(bytes) && (extension === "docx" || extension === "doc")) {
    throw new DocumentRejectedError("ENCRYPTED");
  }
  const type = TYPE_BY_EXTENSION[extension];
  const matches =
    (type === "application/pdf" && isPdf(bytes)) ||
    (type === DOCX_MIME_TYPE && isZip(bytes)) ||
    (type === "text/plain" && !isPdf(bytes) && !isZip(bytes) && !isOfficeContainer(bytes));
  if (!type || !matches) throw new DocumentRejectedError("UNSUPPORTED_TYPE");
  return type;
}

async function readPdf(bytes: Uint8Array): Promise<string> {
  let pages: string[];
  try {
    // pdf.js takes ownership of its buffer, so give it a copy.
    const pdf = await getDocumentProxy(Uint8Array.from(bytes));
    try {
      if (pdf.numPages > MAX_PAGES) throw new DocumentRejectedError("TOO_LONG");
      pages = (await extractText(pdf, { mergePages: false })).text;
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (error) {
    if (error instanceof DocumentRejectedError) throw error;
    const encrypted = error instanceof Error && error.name === "PasswordException";
    throw new DocumentRejectedError(encrypted ? "ENCRYPTED" : "CORRUPTED", { cause: error });
  }
  // A page break inside a page would shift every later page number.
  const text = pages.map((page) => page.replaceAll(PAGE_BREAK, " ")).join(PAGE_BREAK);
  if (text.trim() === "") throw new DocumentRejectedError("NO_TEXT");
  return text;
}

async function readDocx(bytes: Uint8Array): Promise<string> {
  let parts: Unzipped;
  let total = 0;
  try {
    parts = unzipSync(bytes, {
      // Text only. Images, fonts and embedded files are never decompressed.
      filter: ({ name, originalSize }) => {
        if (!/\.(xml|rels)$/.test(name)) return false;
        total += originalSize;
        if (total > MAX_DOCX_BYTES) throw new DocumentRejectedError("TOO_LONG");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof DocumentRejectedError) throw error;
    throw new DocumentRejectedError("CORRUPTED", { cause: error });
  }
  if (!parts["word/document.xml"]) throw new DocumentRejectedError("UNSUPPORTED_TYPE");

  try {
    const buffer = Buffer.from(zipSync(parts, { level: 0 }));
    const { value } = await mammoth.extractRawText({ buffer });
    return value;
  } catch (error) {
    throw new DocumentRejectedError("CORRUPTED", { cause: error });
  }
}

function readPlainText(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    throw new DocumentRejectedError("CORRUPTED", { cause: error });
  }
  // Binary data that happens to be valid UTF-8.
  if (text.includes("\0")) throw new DocumentRejectedError("UNSUPPORTED_TYPE");
  return text;
}

/** One line per paragraph, without control characters or runs of blank lines. */
const tidy = (text: string, keepPageBreaks: boolean) =>
  text
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex -- removing them is the point
    .replace(keepPageBreaks ? /[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g : /[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .replace(/[^\S\n\f]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();

export interface ExtractedDocument {
  mimeType: DocumentMimeType;
  text: string;
}

/** Validates a file and returns its text, or throws DocumentRejectedError. */
export async function extractDocument(
  fileName: string,
  bytes: Uint8Array,
): Promise<ExtractedDocument> {
  if (bytes.byteLength === 0) throw new DocumentRejectedError("EMPTY");
  const mimeType = detectType(fileName, bytes);
  const raw =
    mimeType === "application/pdf"
      ? await readPdf(bytes)
      : mimeType === DOCX_MIME_TYPE
        ? await readDocx(bytes)
        : readPlainText(bytes);
  const text = tidy(raw, mimeType === "application/pdf");
  if (text === "") throw new DocumentRejectedError("EMPTY");
  if (text.length > MAX_TEXT_CHARACTERS) throw new DocumentRejectedError("TOO_LONG");
  return { mimeType, text };
}

/**
 * A name that is safe to store and display: no folders, control characters or
 * text-direction tricks. Storage paths never use it.
 */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? "";
  const clean = base
    // eslint-disable-next-line no-control-regex -- removing them is the point
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean === "" || /^\.+$/.test(clean)) return "resume";
  if (clean.length <= 200) return clean;
  const extension = /\.[a-z0-9]{1,5}$/i.exec(clean)?.[0] ?? "";
  return clean.slice(0, 200 - extension.length) + extension;
}
