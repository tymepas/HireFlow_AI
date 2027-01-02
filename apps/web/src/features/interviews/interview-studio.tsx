"use client";

import {
  endpoints,
  type InterviewDetail,
  type InterviewNote,
  type InterviewQuestion,
} from "@hireflow/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { SectionLink } from "@/components/section-link";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth";
import { EvidenceLedger } from "@/features/evidence/evidence-ledger";
import { formatDateTime } from "@/lib/format";
import { errorMessage, useApiData } from "@/lib/use-api-data";
import { INTERVIEW_STATUS } from "./interviews-screen";
import { NoteForm } from "./note-form";

type Message = { text: string; isError?: boolean; showLedger?: boolean };

function Notice({ message }: { message: Message | null }) {
  if (!message) return null;
  return (
    <p
      role={message.isError ? "alert" : "status"}
      className={message.isError ? "text-sm text-destructive" : "text-sm font-medium"}
    >
      {message.text}
      {message.showLedger && (
        <>
          {" "}
          <SectionLink targetId="ledger-title" className="text-accent-foreground underline">
            Review in the ledger
          </SectionLink>
        </>
      )}
    </p>
  );
}

/** Everything the nested questions and notes share. */
interface Studio {
  detail: InterviewDetail;
  labels: Map<string, string>;
  onChange: () => void;
  onSuggested: () => void;
}

/** One interview: questions with notes, the evidence they lead to, and reports. */
export function InterviewStudio({ sessionId }: { sessionId: string }) {
  const { api } = useAuth();
  const [ledgerRun, setLedgerRun] = useState(0);
  const loaded = useApiData(
    useCallback(async () => {
      const [detail, health] = await Promise.all([
        api(endpoints.getInterview, { params: { sessionId } }),
        api(endpoints.getHealth),
      ]);
      const job = await api(endpoints.getJob, { params: { jobId: detail.session.jobId } });
      return {
        detail,
        labels: new Map(job.requirements.map(({ id, label }) => [id, label])),
        isMock: health.aiMode === "mock",
      };
    }, [api, sessionId]),
  );
  if (loaded.status === "loading") return <LoadingNote>Loading the interview…</LoadingNote>;
  if (loaded.status === "error") return <LoadError message={loaded.message} onRetry={loaded.reload} />;

  const { detail, labels, isMock } = loaded.data;
  const { session, candidateName, jobTitle } = detail;
  const studio: Studio = {
    detail,
    labels,
    onChange: loaded.reload,
    onSuggested: () => setLedgerRun((run) => run + 1),
  };
  return (
    <div className="space-y-10">
      <header className="space-y-1">
        <Link href="/interviews" className="text-sm text-accent-foreground hover:underline">
          All interviews
        </Link>
        <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">
          {candidateName}
        </h1>
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {session.title} for{" "}
          <Link
            href={`/candidates/${session.candidateId}?job=${session.jobId}`}
            className="text-accent-foreground hover:underline"
          >
            {jobTitle}
          </Link>
          . {INTERVIEW_STATUS[session.status]}.
        </p>
      </header>

      <Questions studio={studio} isMock={isMock} />
      <EvidenceLedger key={ledgerRun} jobId={session.jobId} candidateId={session.candidateId} />
      <Reports detail={detail} />
    </div>
  );
}

function Questions({ studio, isMock }: { studio: Studio; isMock: boolean }) {
  const { api } = useAuth();
  const { questions, notes, session } = studio.detail;
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const initial = questions.filter(({ kind }) => kind === "INITIAL");

  const generate = async () => {
    setPending(true);
    setMessage(null);
    try {
      const result = await api(endpoints.generateQuestions, {
        params: { sessionId: session.id },
        body: {},
      });
      if (result.discarded > 0) {
        setMessage({ text: `${result.discarded} discarded, because they broke a question rule.` });
      }
      studio.onChange();
    } catch (error) {
      setMessage({ text: errorMessage(error), isError: true });
    }
    setPending(false);
  };

  return (
    <section aria-labelledby="questions-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h2 id="questions-title" className="text-lg font-semibold tracking-tight">
          Questions and notes
        </h2>
        <Button
          variant={initial.length === 0 ? "default" : "outline"}
          disabled={pending}
          onClick={() => void generate()}
        >
          {pending ? "Writing questions…" : initial.length === 0 ? "Write questions" : "Write more"}
        </Button>
      </div>
      <p className="max-w-prose text-sm text-muted-foreground">
        Questions explore what the approved evidence does not cover yet. Ask the ones you find
        useful. Notes cannot be edited, because evidence quotes them.
        {isMock && " Demo mode: questions come from simple rules, not an AI model."}
      </p>
      <Notice message={message} />

      {initial.length > 0 && (
        <ol className="divide-y rounded-lg border bg-card">
          {initial.map((question) => (
            <li key={question.id} className="p-4 sm:p-5">
              <QuestionItem question={question} studio={studio} />
            </li>
          ))}
        </ol>
      )}

      <div className="space-y-4 rounded-lg border bg-card p-4 sm:p-5">
        <h3 className="font-medium">Other notes</h3>
        {notes
          .filter(({ questionId }) => questionId === null)
          .map((note) => (
            <NoteItem key={note.id} note={note} studio={studio} />
          ))}
        <NoteForm
          sessionId={session.id}
          questionId={null}
          label="Anything that no question covers"
          onSaved={studio.onChange}
        />
      </div>
    </section>
  );
}

function QuestionItem({ question, studio }: { question: InterviewQuestion; studio: Studio }) {
  const notes = studio.detail.notes.filter(({ questionId }) => questionId === question.id);
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">
          {question.kind === "FOLLOW_UP" && "Follow-up: "}
          {studio.labels.get(question.requirementId) ?? "A requirement that is no longer in the job"}
        </p>
        <h3 className="max-w-prose font-medium [overflow-wrap:anywhere]">{question.text}</h3>
        <p className="max-w-prose text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Why ask: {question.rationale}
        </p>
      </div>
      {notes.map((note) => (
        <NoteItem key={note.id} note={note} studio={studio} />
      ))}
      <NoteForm
        sessionId={question.sessionId}
        questionId={question.id}
        label={notes.length === 0 ? "What did the candidate say?" : "Add another note"}
        about={question.text}
        onSaved={studio.onChange}
      />
    </div>
  );
}

/** A saved note with what can be done with it, and the follow-ups it prompted. */
function NoteItem({ note, studio }: { note: InterviewNote; studio: Studio }) {
  const { api } = useAuth();
  const [pending, setPending] = useState<"evidence" | "follow-up" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const followUps = studio.detail.questions.filter(({ triggerNoteId }) => triggerNoteId === note.id);
  const request = { params: { sessionId: note.sessionId }, body: { noteIds: [note.id] } };

  const run = async (kind: "evidence" | "follow-up", action: () => Promise<Message | null>) => {
    setPending(kind);
    setMessage(null);
    try {
      setMessage(await action());
    } catch (error) {
      setMessage({ text: errorMessage(error), isError: true });
    }
    setPending(null);
  };
  const suggest = () =>
    run("evidence", async () => {
      const { proposals, discarded } = await api(endpoints.proposeEvidenceFromNotes, request);
      studio.onSuggested();
      const text = [
        proposals.length === 0
          ? "No new suggestions from this note."
          : `Found ${proposals.length} ${proposals.length === 1 ? "suggestion" : "suggestions"} for you to review.`,
        discarded > 0 && `${discarded} discarded, because a quoted passage could not be used.`,
      ]
        .filter(Boolean)
        .join(" ");
      return { text, showLedger: proposals.length > 0 };
    });
  const ask = () =>
    run("follow-up", async () => {
      const { questions } = await api(endpoints.generateFollowUps, request);
      if (questions.length === 0) return { text: "No new follow-up question for this note." };
      studio.onChange();
      return null;
    });

  return (
    <div className="space-y-3 border-l-2 border-accent-border pl-3">
      <div className="space-y-1">
        <p className="max-w-prose font-serif leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
          {note.text}
        </p>
        <p className="text-xs text-muted-foreground">Note, {formatDateTime(note.createdAt)}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={pending !== null} onClick={() => void suggest()}>
          {pending === "evidence" ? "Reading the note…" : "Find evidence in note"}
        </Button>
        <Button size="sm" variant="outline" disabled={pending !== null} onClick={() => void ask()}>
          {pending === "follow-up" ? "Writing…" : "Write a follow-up"}
        </Button>
      </div>
      <Notice message={message} />
      {followUps.map((question) => (
        <QuestionItem key={question.id} question={question} studio={studio} />
      ))}
    </div>
  );
}

function Reports({ detail: { session, reports } }: { detail: InterviewDetail }) {
  const { api } = useAuth();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const create = async () => {
    setPending(true);
    setMessage(null);
    try {
      const report = await api(endpoints.createReport, { params: { sessionId: session.id } });
      router.push(`/reports/${report.id}`);
    } catch (error) {
      setMessage({ text: errorMessage(error), isError: true });
      setPending(false);
    }
  };
  return (
    <section aria-labelledby="reports-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h2 id="reports-title" className="text-lg font-semibold tracking-tight">
          Evaluation report
        </h2>
        <Button disabled={pending} onClick={() => void create()}>
          {pending ? "Saving…" : "Create report"}
        </Button>
      </div>
      <p className="max-w-prose text-sm text-muted-foreground">
        A report records the approved evidence as it is now. Suggestions that are still waiting are
        left out, so review them first.
      </p>
      <Notice message={message} />
      {reports.length > 0 && (
        <ul className="divide-y rounded-lg border bg-card text-sm">
          {reports.map((report) => (
            <li key={report.id} className="px-4 py-3">
              <Link
                href={`/reports/${report.id}`}
                className="font-medium text-accent-foreground hover:underline"
              >
                Report from {formatDateTime(report.createdAt)}
              </Link>
              <span className="text-muted-foreground">, ledger version {report.ledgerVersion}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
