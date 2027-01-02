"use client";

import { endpoints, type CandidateQueryResponse, type Job } from "@hireflow/shared";
import { useCallback, useId, useRef, useState, type FormEvent } from "react";
import { LoadError, LoadingNote } from "@/components/load-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth";
import { errorMessage, useApiData } from "@/lib/use-api-data";
import { QueryAnswer, QuestionButtons } from "./query-answer";

const EXAMPLES = [
  "Which candidates mention TypeScript?",
  "Show candidates with documented mentoring experience",
  "Which requirements have unresolved evidence?",
  "Which evidence items have conflicts?",
  "Which resumes have not been processed?",
];

/** Questions about the candidate pool, answered from stored evidence. */
export function QueryScreen() {
  const { api } = useAuth();
  const load = useCallback(async () => {
    const [jobs, health] = await Promise.all([
      api(endpoints.listJobs, { query: { limit: 100 } }),
      api(endpoints.getHealth),
    ]);
    return { jobs: jobs.items, isMock: health.aiMode === "mock" };
  }, [api]);
  const loaded = useApiData(load);
  if (loaded.status === "loading") return <LoadingNote>Loading jobs…</LoadingNote>;
  if (loaded.status === "error") {
    return <LoadError message={loaded.message} onRetry={loaded.reload} />;
  }
  return <QueryForm {...loaded.data} />;
}

type Result =
  | { status: "idle" }
  | { status: "asking"; question: string }
  | { status: "error"; question: string; message: string }
  | { status: "done"; question: string; jobId: string | null; response: CandidateQueryResponse };

function QueryForm({ jobs, isMock }: { jobs: Job[]; isMock: boolean }) {
  const { api } = useAuth();
  const ids = useId();
  const input = useRef<HTMLInputElement>(null);
  const [jobId, setJobId] = useState<string | null>(jobs[0]?.id ?? null);
  const [result, setResult] = useState<Result>({ status: "idle" });
  const asking = result.status === "asking";

  const ask = async (text: string) => {
    const question = text.trim();
    if (question === "" || asking) return;
    if (input.current) input.current.value = question;
    setResult({ status: "asking", question });
    try {
      const response = await api(endpoints.queryCandidates, { body: { question, jobId } });
      setResult({ status: "done", question, jobId, response });
    } catch (error) {
      setResult({ status: "error", question, message: errorMessage(error) });
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void ask(input.current?.value ?? "");
  };

  return (
    <div className="space-y-8">
      <form onSubmit={submit} className="space-y-4 rounded-lg border bg-card p-4 sm:p-5">
        <div className="max-w-md space-y-1.5">
          <Label htmlFor={`${ids}-job`}>Search in</Label>
          <select
            id={`${ids}-job`}
            value={jobId ?? ""}
            disabled={asking}
            onChange={(event) => setJobId(event.target.value || null)}
            className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
          >
            {jobs.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
            <option value="">All jobs</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-question`}>Your question</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              ref={input}
              id={`${ids}-question`}
              maxLength={300}
              required
              autoComplete="off"
              placeholder="Which candidates mention…"
              className="min-w-0 flex-1 basis-64 bg-card"
            />
            <Button type="submit" disabled={asking}>
              {asking ? "Searching…" : "Ask"}
            </Button>
          </div>
        </div>
        <p className="max-w-prose text-sm text-muted-foreground">
          Answers come from resumes and approved evidence, with their sources. HireFlow does not
          rank candidates or suggest who to hire.
          {isMock &&
            " Demo mode: questions are matched by keywords, not understood by an AI model, so keep them short."}
        </p>
      </form>

      {result.status === "idle" && (
        <QuestionButtons
          title="Examples"
          level="h2"
          questions={EXAMPLES}
          onAsk={(question) => void ask(question)}
        />
      )}
      {asking && <LoadingNote>Searching resumes and evidence…</LoadingNote>}
      {result.status === "error" && (
        <LoadError message={result.message} onRetry={() => void ask(result.question)} />
      )}
      {result.status === "done" && (
        <QueryAnswer
          question={result.question}
          jobId={result.jobId}
          response={result.response}
          onAsk={(question) => void ask(question)}
        />
      )}
    </div>
  );
}
