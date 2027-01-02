import { MAX_DOCUMENT_BYTES } from "@hireflow/shared";
import { createClient } from "@supabase/supabase-js";

/** Create this bucket by hand, as a private bucket. See docs/supabase-setup.md. */
export const DOCUMENT_BUCKET = "documents";

export interface DocumentLocation {
  workspaceId: string;
  /** The candidate for a resume, or the job for a job description. */
  ownerId: string;
  documentId: string;
}

/**
 * Built only from IDs, never from the uploaded file name, which is untrusted and
 * may contain personal data.
 */
export type DocumentStorage = ReturnType<typeof createDocumentStorage>;

export const documentPath = ({ workspaceId, ownerId, documentId }: DocumentLocation) =>
  `${workspaceId}/${ownerId}/${documentId}`;

/**
 * Private file storage. The secret key bypasses every storage policy, so this must
 * stay on the server, and callers must check workspace membership first. Paths are
 * never sent to the browser.
 */
export function createDocumentStorage(supabaseUrl: string, secretKey: string) {
  const { storage } = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const bucket = storage.from(DOCUMENT_BUCKET);

  return {
    /** Fails if the path already exists, so a document is never silently replaced. */
    async upload(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
      if (bytes.byteLength > MAX_DOCUMENT_BYTES) throw new Error("The document is too large");
      const { error } = await bucket.upload(path, bytes, { contentType, upsert: false });
      if (error) throw new Error("Could not store the document", { cause: error });
    },

    async download(path: string): Promise<Uint8Array> {
      const { data, error } = await bucket.download(path);
      if (error) throw new Error("Could not read the document", { cause: error });
      return new Uint8Array(await data.arrayBuffer());
    },

    /** Call this when a candidate is deleted. The database cascade does not reach files. */
    async remove(paths: string[]): Promise<void> {
      const { error } = await bucket.remove(paths);
      if (error) throw new Error("Could not delete the documents", { cause: error });
    },

    async describeBucket(): Promise<{ isPublic: boolean } | null> {
      const { data, error } = await storage.getBucket(DOCUMENT_BUCKET);
      return error ? null : { isPublic: data.public };
    },
  };
}
