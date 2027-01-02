"use client";

import { endpoints, type JobDetail } from "@hireflow/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/features/auth";
import {
  afterFailure,
  ANALYSIS_TIMEOUT_MS,
  describeJob,
  describeResult,
  JOB_GONE,
  RELOAD_FAILED,
  RELOAD_TIMEOUT_MS,
  runningAnalysis,
  startAnalysis,
  type Analysis,
  type Notice,
} from "./analyze-job";
import { withTimeout } from "./create-job-timeout";
import { isMissingJob } from "./job-detail";

interface State {
  /** The analysis this screen is waiting for. */
  analysis: Analysis | null;
  /** True while the job is read again. */
  checking: boolean;
  /** Newer than the loaded job. Null when the job is gone, undefined when nothing is newer. */
  latest: JobDetail | null | undefined;
  notice: Notice | null;
  /** The job must be read again before another analysis is offered. */
  mustCheck: boolean;
}

/** Analyzes one job and keeps its details current. `loaded` is the job as the page read it. */
export function useJobAnalysis(jobId: string, loaded: JobDetail | null | undefined) {
  const { state: auth, api } = useAuth();
  const key =
    auth.status === "signed_in" ? `${auth.user.id}/${auth.workspace?.id}/${jobId}` : jobId;
  const [state, setState] = useState<State>(() => ({
    // Still running from an earlier visit to this page.
    analysis: runningAnalysis(key),
    checking: false,
    latest: undefined,
    notice: null,
    mustCheck: false,
  }));
  const { analysis, checking, latest, notice, mustCheck } = state;
  const detail = latest === undefined ? loaded : latest;

  // State updates wait for a render. This stops a second click before that.
  const busy = useRef(false);
  const isBusy = analysis !== null || checking;
  useEffect(() => {
    busy.current = isBusy;
  }, [isBusy]);

  /** The job as it is now, null if it is gone, or undefined if it could not be read. */
  const readJob = useCallback(async () => {
    try {
      return await withTimeout(
        (signal) => api(endpoints.getJob, { params: { jobId }, signal }),
        RELOAD_TIMEOUT_MS,
      );
    } catch (error) {
      return isMissingJob(error) ? null : undefined;
    }
  }, [api, jobId]);

  useEffect(() => {
    if (!analysis) return;
    let current = true;
    const finish = (result: Pick<State, "latest" | "notice" | "mustCheck">) => {
      if (!current) return;
      setState((old) => ({
        ...result,
        analysis: null,
        checking: false,
        latest: result.latest === undefined ? old.latest : result.latest,
      }));
    };
    const settle = async () => {
      const answer = await analysis.answer;
      if (!current) return;
      if ("detail" in answer) {
        finish({ latest: answer.detail, notice: describeResult(answer.detail), mustCheck: false });
        return;
      }
      const { failure } = answer;
      if (failure.kind === "missing") {
        finish({ latest: null, notice: JOB_GONE, mustCheck: false });
        return;
      }
      if (failure.kind === "refused") {
        finish({ latest: undefined, ...afterFailure(failure, analysis.before, undefined) });
        return;
      }
      // The server may have changed the job. Reading it never starts another analysis.
      setState((old) => ({ ...old, checking: true }));
      const after = await readJob();
      if (after === null) finish({ latest: null, notice: JOB_GONE, mustCheck: false });
      else finish({ latest: after, ...afterFailure(failure, analysis.before, after) });
    };
    void settle();
    return () => {
      current = false;
    };
  }, [analysis, readJob]);

  const analyze = () => {
    if (busy.current || !detail) return;
    busy.current = true;
    const started = startAnalysis(key, detail, () =>
      withTimeout(
        (signal) => api(endpoints.analyzeJob, { params: { jobId }, signal }),
        ANALYSIS_TIMEOUT_MS,
      ),
    );
    setState((old) => ({ ...old, analysis: started, notice: null }));
  };

  const check = async () => {
    if (busy.current) return;
    busy.current = true;
    setState((old) => ({ ...old, checking: true, notice: null }));
    const after = await readJob();
    setState((old) => ({
      ...old,
      checking: false,
      ...(after === undefined
        ? { notice: RELOAD_FAILED, mustCheck: true }
        : { latest: after, notice: after && describeJob(after), mustCheck: false }),
    }));
  };

  const phase = checking ? "checking" : analysis ? "analyzing" : "idle";
  return { detail, phase, notice, mustCheck, analyze, check } as const;
}
