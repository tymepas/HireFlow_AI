import { MAX_DOCUMENT_BYTES, MAX_RESUMES_PER_UPLOAD } from "@hireflow/shared";
import busboy from "busboy";
import type { Request } from "express";
import { AppError } from "../utils/errors.js";

export interface UploadedFile {
  /** As sent by the client. Untrusted: clean it with safeFileName(). */
  name: string;
  /** Empty when the file was too large. */
  bytes: Uint8Array;
  tooLarge: boolean;
}

const MAX_REQUEST_BYTES = MAX_RESUMES_PER_UPLOAD * MAX_DOCUMENT_BYTES + 1024 * 1024;

/**
 * Reads the `files` field of a multipart request into memory. A file over the
 * limit is skipped and flagged, so the others in the same request still succeed.
 */
export async function readUploadedFiles(req: Request): Promise<UploadedFile[]> {
  if (!req.is("multipart/form-data")) {
    throw new AppError("UNSUPPORTED_MEDIA_TYPE", "Send the resumes as multipart form data");
  }
  if (Number(req.get("content-length") ?? 0) > MAX_REQUEST_BYTES) {
    throw new AppError("PAYLOAD_TOO_LARGE", "The upload is too large");
  }

  const files: UploadedFile[] = [];
  await new Promise<void>((resolve, reject) => {
    const invalid = () => reject(new AppError("VALIDATION_ERROR", "The upload could not be read"));
    let parser: busboy.Busboy;
    try {
      parser = busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: {
          // One more than allowed, because the parser also flags a file of exactly the limit.
          fileSize: MAX_DOCUMENT_BYTES + 1,
          files: MAX_RESUMES_PER_UPLOAD,
          fields: 10,
          parts: 30,
        },
      });
    } catch {
      invalid();
      return;
    }
    parser.on("file", (field, stream, info) => {
      if (field !== "files") {
        stream.resume();
        return;
      }
      const chunks: Buffer[] = [];
      let tooLarge = false;
      stream.on("data", (chunk: Buffer) => {
        if (!tooLarge) chunks.push(chunk);
      });
      stream.on("limit", () => {
        tooLarge = true;
        chunks.length = 0;
      });
      stream.on("close", () => {
        files.push({ name: info.filename ?? "", bytes: Buffer.concat(chunks), tooLarge });
      });
    });
    parser.on("filesLimit", () =>
      reject(
        new AppError("PAYLOAD_TOO_LARGE", `Upload at most ${MAX_RESUMES_PER_UPLOAD} files at a time`),
      ),
    );
    parser.on("error", invalid);
    parser.on("close", resolve);
    req.on("aborted", invalid);
    req.pipe(parser);
  });
  if (files.length === 0) {
    throw new AppError("VALIDATION_ERROR", "Choose at least one resume to upload");
  }
  return files;
}
