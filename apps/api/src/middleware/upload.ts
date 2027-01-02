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
 * A request that is malformed, cut short or aborted is refused as a whole, so
 * nothing is ever saved from an incomplete upload.
 */
export async function readUploadedFiles(req: Request): Promise<UploadedFile[]> {
  if (!req.is("multipart/form-data")) {
    throw new AppError("UNSUPPORTED_MEDIA_TYPE", "Send the resumes as multipart form data");
  }
  if (Number(req.get("content-length") ?? 0) > MAX_REQUEST_BYTES) {
    throw new AppError("PAYLOAD_TOO_LARGE", "The upload is too large");
  }

  const files = await parseFiles(req);
  if (files.length === 0) {
    throw new AppError("VALIDATION_ERROR", "Choose at least one resume to upload");
  }
  return files;
}

function parseFiles(req: Request): Promise<UploadedFile[]> {
  return new Promise((resolve, reject) => {
    const files: UploadedFile[] = [];
    let parser: busboy.Busboy | undefined;
    let settled = false;

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      req.off("aborted", invalid);
      finish();
    };
    const fail = (error: AppError) =>
      settle(() => {
        files.length = 0;
        if (parser) {
          req.unpipe(parser);
          // Ends a file that is still open. Its error goes to the listeners below.
          parser.destroy();
        }
        // Read and drop the rest, so that the client can receive the answer.
        req.resume();
        reject(error);
      });
    function invalid() {
      fail(new AppError("VALIDATION_ERROR", "The upload could not be read"));
    }

    // The client may have gone away while its access was being checked.
    if (req.destroyed) return invalid();
    req.on("aborted", invalid);
    // Kept after the request is settled: a late error without a listener would
    // stop the whole process.
    req.on("error", invalid);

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
      return invalid();
    }
    parser.on("error", invalid);
    parser.on("file", (field, stream, info) => {
      // When a request ends inside a file, the parser reports it on the file's own
      // stream, whatever the field is called.
      stream.on("error", invalid);
      if (field !== "files" || settled) {
        stream.resume();
        return;
      }
      const chunks: Buffer[] = [];
      let tooLarge = false;
      stream.on("data", (chunk: Buffer) => {
        if (!tooLarge && !settled) chunks.push(chunk);
      });
      stream.on("limit", () => {
        tooLarge = true;
        chunks.length = 0;
      });
      // "end" means the whole file arrived. "close" also follows an error.
      stream.on("end", () => {
        if (!settled) {
          files.push({ name: info.filename ?? "", bytes: Buffer.concat(chunks), tooLarge });
        }
      });
    });
    parser.on("filesLimit", () =>
      fail(
        new AppError("PAYLOAD_TOO_LARGE", `Upload at most ${MAX_RESUMES_PER_UPLOAD} files at a time`),
      ),
    );
    parser.on("close", () => settle(() => resolve(files)));
    req.pipe(parser);
  });
}
