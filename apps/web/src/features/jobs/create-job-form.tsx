"use client";

import { endpoints } from "@hireflow/shared";
import { Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/features/auth";
import { ApiRequestError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  acknowledge,
  discardDraft,
  draftOwner,
  hasSent,
  isUnresolved,
  keepDraft,
  markConflict,
  markCreated,
  markRefused,
  markSent,
  onCreated,
  readCreated,
  readDraft,
  readWarnings,
  type Submission,
} from "./create-job-draft";
import { explainFailure } from "./create-job-failure";
import {
  checkJob,
  DESCRIPTION_MAX,
  formatCount,
  JOB_FIELDS,
  readDescriptionFile,
  type JobErrors,
  type JobField,
  type JobValues,
} from "./create-job-input";
import { withTimeout } from "./create-job-timeout";

const EMPTY: JobValues = { title: "", department: "", location: "", description: "" };

/** Creates a job, then opens the list of jobs. */
export function CreateJobForm() {
  const id = useId();
  const router = useRouter();
  const { state, api } = useAuth();
  const owner =
    state.status === "signed_in" && state.workspace
      ? draftOwner(state.user.id, state.workspace.id)
      : null;

  const [draft, setDraft] = useState(() => readDraft(owner));
  const [values, setValues] = useState(draft?.values ?? EMPTY);
  const [restored, setRestored] = useState(draft !== null);
  // Requests that may have created a job, also from an earlier form.
  const [unconfirmed, setUnconfirmed] = useState(() => readWarnings(owner));
  const [dismissed, setDismissed] = useState<Submission | null>(null);
  const dismissedNote = useRef<HTMLParagraphElement>(null);
  const [submitted, setSubmitted] = useState(false);
  /** The idempotency key of the request that this form is waiting for. */
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const pending = pendingKey !== null;
  const [refusal, setRefusal] = useState<{ fields: JobErrors; message: string | null } | null>(null);
  const [file, setFile] = useState<{ ok: boolean; message: string } | null>(null);
  /** The name of the file that is being read. */
  const [reading, setReading] = useState<string | null>(null);
  // The read whose text may still be used. A newer file or an edit takes its place.
  const currentRead = useRef<symbol | null>(null);
  // State updates wait for a render. This stops a second click before that.
  const sending = useRef(false);
  const mounted = useRef(false);

  // An earlier form's request can succeed while this one is open. This renders before the
  // next click or key, so that what was already created cannot be sent once more.
  const created = useSyncExternalStore(
    onCreated,
    () => readCreated(owner),
    () => readCreated(null),
  );
  const [seen, setSeen] = useState(created);
  const [confirmed, setConfirmed] = useState<readonly Submission[]>([]);
  if (created !== seen) {
    setSeen(created);
    // Not the job that this form is creating: that one opens the list.
    const late = created.filter(
      (submission) => !seen.includes(submission) && submission.idempotencyKey !== pendingKey,
    );
    if (late.length > 0) {
      const keys = new Set(late.map(({ idempotencyKey }) => idempotencyKey));
      setConfirmed((current) => [...current, ...late]);
      setUnconfirmed((current) => current.filter((other) => !keys.has(other.idempotencyKey)));
      // Details that were changed since are another job, and stay.
      if (owner && !pending && late.some((submission) => hasSent(submission, owner, values))) {
        setValues(EMPTY);
        setDraft(null);
        setRestored(false);
        setSubmitted(false);
        setRefusal(null);
        setFile(null);
      }
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The session can end at any time and takes this form off the page, so the text is
  // kept as it changes. Cancel and Create Job discard it.
  useEffect(() => {
    if (owner) keepDraft(owner, values);
  }, [owner, values]);

  // The button that had the focus is gone. Not the next button: a key that is still held
  // down would press that one too.
  useEffect(() => {
    if (dismissed) dismissedNote.current?.focus();
  }, [dismissed]);

  const result = checkJob(values);
  const errorFor = (field: JobField) => {
    // A missing value is only an error after submitting. Text that is too long always is.
    const show = submitted || values[field].trim() !== "";
    return (show && !result.ok ? result.errors[field] : undefined) ?? refusal?.fields[field];
  };
  const focusFirst = (errors: JobErrors) => {
    const field = JOB_FIELDS.find((name) => errors[name]);
    if (field) document.getElementById(`${id}-${field}`)?.focus();
  };

  const change = (field: JobField, value: string) => {
    if (sending.current) return;
    setValues((current) => ({ ...current, [field]: value }));
    setRestored(false);
    // Keep what the server said about the other fields.
    setRefusal(
      (current) => current && { fields: { ...current.fields, [field]: undefined }, message: null },
    );
  };

  /** Only hides the warning. What happened to the request is as unknown as before. */
  const dismiss = (submission: Submission) => {
    acknowledge(submission);
    setUnconfirmed((current) => current.filter((other) => other !== submission));
    setDraft((current) =>
      current?.warning === submission ? { ...current, warning: null } : current,
    );
    setDismissed(submission);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // RequireAuth shows this form to signed-in members only, so there is an owner.
    if (sending.current || !owner) return;
    // The text on the page is about to be replaced. The note about the file says so.
    if (currentRead.current) return;
    setSubmitted(true);
    setRefusal(null);
    if (!result.ok) {
      focusFirst(result.errors);
      return;
    }

    const { job } = result;
    sending.current = true;
    setDismissed(null);
    setConfirmed([]);
    const submission = markSent(owner, values);
    setPendingKey(submission.idempotencyKey);
    try {
      const body = { ...job, idempotencyKey: submission.idempotencyKey };
      await withTimeout((signal) => api(endpoints.createJob, { body, signal }));
    } catch (error) {
      // An earlier request with the same key has succeeded meanwhile, so the job exists.
      if (!isUnresolved(submission)) {
        if (mounted.current) router.replace("/jobs");
        return;
      }
      const failure = explainFailure(error);
      if (failure.kind === "refused") {
        const isConflict = error instanceof ApiRequestError && error.code === "CONFLICT";
        (isConflict ? markConflict : markRefused)(submission);
        setRefusal(failure);
        focusFirst(failure.fields);
      }
      // An earlier request may have worked, even when the server refuses this one.
      setUnconfirmed(readWarnings(owner));
      sending.current = false;
      setPendingKey(null);
      return;
    }
    // The form stays locked while the list opens.
    markCreated(submission);
    if (mounted.current) router.replace("/jobs");
  };

  const stopReading = () => {
    currentRead.current = null;
    setReading(null);
  };

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const chosen = input.files?.[0];
    // Lets the same file be chosen again after it is corrected.
    input.value = "";
    if (!chosen || sending.current) return;
    const thisRead = Symbol();
    currentRead.current = thisRead;
    setReading(chosen.name);
    setFile(null);
    const read = await readDescriptionFile(chosen);
    // Another file was chosen, or the description was edited. Both are newer than this.
    if (currentRead.current !== thisRead) return;
    stopReading();
    if (read.ok) change("description", read.text);
    setFile({
      ok: read.ok,
      message: read.ok ? `Added the text from ${chosen.name}.` : `${chosen.name}: ${read.message}`,
    });
  };

  const fieldProps = (field: JobField, note?: string) => {
    const error = errorFor(field);
    return {
      id: `${id}-${field}`,
      name: field,
      value: values[field],
      readOnly: pending,
      "aria-invalid": error ? true : undefined,
      "aria-describedby": cn(note, error && `${id}-${field}-error`) || undefined,
    };
  };
  const errorNote = (field: JobField) => {
    const error = errorFor(field);
    return error && <FieldError id={`${id}-${field}-error`}>{error}</FieldError>;
  };
  const length = values.description.trim().length;

  return (
    <form
      noValidate
      aria-label="Create job"
      aria-busy={pending}
      onSubmit={(event) => void submit(event)}
      className="max-w-3xl space-y-5 rounded-lg border bg-card p-4 shadow-xs sm:p-5"
    >
      {restored && (
        <p role="status" className="text-sm">
          The details you entered before are back.{" "}
          {draft?.warning
            ? "They were already sent once, so this job may exist."
            : "Check them before you create the job."}
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor={`${id}-title`}>Job title</Label>
        <Input
          {...fieldProps("title")}
          aria-required
          autoComplete="off"
          className="h-11"
          onChange={(event) => change("title", event.target.value)}
        />
        {errorNote("title")}
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${id}-department`}>
            Department <Optional />
          </Label>
          <Input
            {...fieldProps("department")}
            autoComplete="off"
            className="h-11"
            onChange={(event) => change("department", event.target.value)}
          />
          {errorNote("department")}
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${id}-location`}>
            Location <Optional />
          </Label>
          <Input
            {...fieldProps("location")}
            autoComplete="off"
            className="h-11"
            onChange={(event) => change("location", event.target.value)}
          />
          {errorNote("location")}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${id}-description`}>Job description</Label>
        {/* The invisible input covers the area, so the browser handles both clicks and drops. */}
        <div className="group relative flex flex-col items-center gap-1 rounded-md border border-dashed border-border-upload bg-background px-4 py-5 text-center focus-within:ring-[3px] focus-within:ring-ring/50 hover:bg-row-selected">
          <Upload aria-hidden className="size-5 text-accent-foreground" />
          <label htmlFor={`${id}-file`} className="text-sm font-medium">
            Choose a .txt file or drop it here
          </label>
          {/* Muted text is too light on the teal hover tint. See tokens.css. */}
          <p
            id={`${id}-file-hint`}
            className="text-[13px] leading-[19px] text-muted-foreground group-hover:text-foreground"
          >
            Its text replaces the description below.
          </p>
          <input
            id={`${id}-file`}
            type="file"
            accept=".txt,text/plain"
            disabled={pending}
            aria-invalid={file && !file.ok ? true : undefined}
            aria-describedby={cn(`${id}-file-hint`, (file || reading !== null) && `${id}-file-note`)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            onChange={(event) => void chooseFile(event)}
          />
        </div>
        {reading !== null && (
          <p
            id={`${id}-file-note`}
            role="status"
            className="text-sm [overflow-wrap:anywhere] text-muted-foreground"
          >
            Reading {reading}… You can create the job after that. To stop it, edit the description.
          </p>
        )}
        {file &&
          (file.ok ? (
            <p
              id={`${id}-file-note`}
              role="status"
              className="text-sm [overflow-wrap:anywhere] text-muted-foreground"
            >
              {file.message}
            </p>
          ) : (
            <FieldError id={`${id}-file-note`}>{file.message}</FieldError>
          ))}
        <Textarea
          {...fieldProps("description", `${id}-count`)}
          aria-required
          placeholder="Or paste the full job description"
          className="max-h-[32rem] min-h-60 aria-invalid:border-destructive aria-invalid:ring-destructive/20"
          onChange={(event) => {
            change("description", event.target.value);
            stopReading();
            setFile(null);
          }}
        />
        <p
          id={`${id}-count`}
          className={cn(
            "text-right text-[13px] leading-[19px] tabular-nums",
            length > DESCRIPTION_MAX ? "font-medium text-destructive" : "text-muted-foreground",
          )}
        >
          {formatCount(length)} / {formatCount(DESCRIPTION_MAX)} characters
        </p>
        {errorNote("description")}
      </div>

      {!pending &&
        unconfirmed.map((submission) => (
          <UnconfirmedWarning
            key={submission.id}
            title={submission.title}
            onDismiss={() => dismiss(submission)}
          />
        ))}
      {/* Always on the page, so that screen readers announce what is added to it. */}
      <div
        role="status"
        className={confirmed.length > 0 ? "space-y-1 rounded-md border p-3 text-sm" : "sr-only"}
      >
        {confirmed.map(({ id: key, title }) => (
          <p key={key} className="[overflow-wrap:anywhere]">
            <span className="font-medium">Job created:</span> “{title}”, which you sent earlier.
          </p>
        ))}
        {confirmed.length > 0 && (
          <Link
            href="/jobs"
            target="_blank"
            className="inline-block font-medium text-accent-foreground underline underline-offset-4"
          >
            See the list of jobs in a new tab
          </Link>
        )}
      </div>
      <p ref={dismissedNote} tabIndex={-1} className="sr-only">
        {dismissed &&
          `Warning about “${dismissed.title}” dismissed. This does not confirm that the job was created.`}
      </p>
      {refusal?.message && (
        <p role="alert" className="text-sm [overflow-wrap:anywhere] text-destructive">
          {refusal.message}
        </p>
      )}
      <p id={`${id}-progress`} role="status" className={pending ? "text-sm" : "sr-only"}>
        {pending &&
          "Creating the job… It cannot be cancelled now, and leaving this page does not stop it."}
      </p>
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        {pending ? (
          // A link cannot be disabled.
          <Button
            type="button"
            variant="outline"
            disabled
            aria-describedby={`${id}-progress`}
            className="h-11"
          >
            Cancel
          </Button>
        ) : (
          <Button asChild variant="outline" className="h-11">
            {/* onNavigate, unlike onClick, ignores clicks that open a new tab or window. */}
            <Link href="/jobs" onNavigate={() => discardDraft()}>
              Cancel
            </Link>
          </Button>
        )}
        {/* Not `disabled`, which would take the keyboard focus away from the button. */}
        <Button
          type="submit"
          aria-disabled={pending || reading !== null || undefined}
          aria-describedby={reading === null ? undefined : `${id}-file-note`}
          className="h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onClick={(event) => {
            // The second click of a double click that dismissed a warning. This button can
            // move under it.
            if (dismissed && event.detail > 1) event.preventDefault();
          }}
        >
          {pending ? "Creating…" : "Create Job"}
        </Button>
      </div>
    </form>
  );
}

/** About one request. Another request for a job with the same title has its own. */
function UnconfirmedWarning({ title, onDismiss }: { title: string; onDismiss: () => void }) {
  const id = useId();
  return (
    <div role="alert" className="space-y-1 rounded-md border p-3 text-sm">
      <p className="font-medium">We could not confirm whether this job was created.</p>
      <p id={id} className="[overflow-wrap:anywhere]">
        <Link
          href="/jobs"
          target="_blank"
          className="font-medium text-accent-foreground underline underline-offset-4"
        >
          Check the list of jobs in a new tab
        </Link>{" "}
        for “{title}” before you try again with other details, because that creates another job.
        Sending the same details again is safe: it does not create a second job.
      </p>
      <Button
        type="button"
        variant="outline"
        aria-describedby={id}
        className="mt-2 h-auto min-h-11 w-full whitespace-normal sm:w-auto"
        onClick={(event) => {
          // The next warning moves up, under the second click of a double click.
          if (event.detail <= 1) onDismiss();
        }}
      >
        I&apos;ve checked Jobs — dismiss this warning
      </Button>
    </div>
  );
}

function Optional() {
  return <span className="font-normal text-muted-foreground">(optional)</span>;
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="text-sm [overflow-wrap:anywhere] text-destructive">
      {children}
    </p>
  );
}
