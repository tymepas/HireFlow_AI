"use client";

import {
  endpoints,
  MAX_RESUMES_PER_UPLOAD,
  type ResumeRejection,
  type ResumeUploadResponse,
} from "@hireflow/shared";
import { Upload } from "lucide-react";
import { useId, useState, type DragEvent } from "react";
import { useAuth } from "@/features/auth";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/use-api-data";

const REJECTION: Record<ResumeRejection, string> = {
  UNSUPPORTED_TYPE: "Not a PDF, DOCX or TXT file, or its contents do not match its name.",
  TOO_LARGE: "Larger than 5 MB.",
  EMPTY: "There is no text in this file.",
  CORRUPTED: "The file is damaged and could not be read.",
  ENCRYPTED: "Password-protected, or an old .doc file. Save it as an unprotected PDF or DOCX.",
  NO_TEXT: "This looks like a scan. Scanned resumes are not supported: upload a file with real text.",
  TOO_LONG: "Too long or too complex for a resume.",
  DUPLICATE: "Already uploaded for this job.",
  STORAGE_FAILED: "The file could not be saved. Try again.",
  BUSY: "The server is busy. Try this file again in a moment.",
};

interface Row {
  fileName: string;
  text: string;
  state: "working" | "done" | "failed";
}

/** Uploads resumes for one job, then extracts each profile in turn. */
export function ResumeUpload({ jobId, onChange }: { jobId: string; onChange: () => void }) {
  const { api } = useAuth();
  const inputId = useId();
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const upload = async (files: File[]) => {
    if (files.length === 0 || busy) return;
    if (files.length > MAX_RESUMES_PER_UPLOAD) {
      setMessage(`Choose at most ${MAX_RESUMES_PER_UPLOAD} files at a time.`);
      return;
    }
    setBusy(true);
    setMessage(null);
    setRows(files.map((file) => ({ fileName: file.name, text: "Uploading…", state: "working" })));
    const body = new FormData();
    for (const file of files) body.append("files", file);

    let results: ResumeUploadResponse["results"];
    try {
      ({ results } = await api(endpoints.uploadResumes, { params: { jobId }, body }));
    } catch (error) {
      setRows([]);
      setMessage(errorMessage(error));
      setBusy(false);
      return;
    }

    setRows(
      results.map((result) =>
        result.outcome === "REJECTED"
          ? { fileName: result.fileName, text: REJECTION[result.reason], state: "failed" }
          : { fileName: result.fileName, text: "Waiting to be read…", state: "working" },
      ),
    );
    onChange();
    for (const [index, result] of results.entries()) {
      if (result.outcome !== "ACCEPTED") continue;
      const update = (change: Partial<Row>) =>
        setRows((current) => current.map((row, i) => (i === index ? { ...row, ...change } : row)));
      update({ text: "Reading the resume…" });
      try {
        const { candidate } = await api(endpoints.processCandidate, {
          params: { candidateId: result.candidate.id },
        });
        update({ text: `Ready: ${candidate.displayName}`, state: "done" });
      } catch (error) {
        update({
          text: `Uploaded, but not read yet. ${errorMessage(error)} You can try again from the list.`,
          state: "failed",
        });
      }
      onChange();
    }
    setBusy(false);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void upload([...event.dataTransfer.files]);
  };

  return (
    <div className="space-y-3">
      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-border-upload bg-card px-4 py-8 text-center focus-within:ring-[3px] focus-within:ring-ring/50 hover:bg-row-selected",
          dragging && "bg-row-selected",
          busy && "pointer-events-none opacity-60",
        )}
      >
        <Upload aria-hidden className="size-5 text-accent-foreground" />
        <span className="text-sm font-medium">Choose resumes or drop them here</span>
        <span className="text-sm text-muted-foreground">
          PDF, DOCX or TXT, up to 5 MB each, {MAX_RESUMES_PER_UPLOAD} at a time. Synthetic resumes
          only.
        </span>
        <input
          id={inputId}
          type="file"
          multiple
          accept=".pdf,.docx,.txt"
          disabled={busy}
          className="sr-only"
          onChange={(event) => {
            void upload([...(event.target.files ?? [])]);
            // Lets the same file be chosen again after a failure.
            event.target.value = "";
          }}
        />
      </label>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      {rows.length > 0 && (
        <ul aria-live="polite" className="divide-y rounded-lg border bg-card text-sm">
          {rows.map((row, index) => (
            <li key={index} className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-2.5">
              <span className="font-medium [overflow-wrap:anywhere]">{row.fileName}</span>
              <span className={row.state === "failed" ? "text-destructive" : "text-muted-foreground"}>
                {row.text}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
