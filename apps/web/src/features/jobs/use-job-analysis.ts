"use client";

import {
  endpoints,
  type ApproveRequirementsBody,
  type JobAnalysisResponse,
  type JobDetail,
} from "@hireflow/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/features/auth";
import {
  afterFailure,
  analysisRequest,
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
import {
  afterApprovalFailure,
  APPROVAL_TIMEOUT_MS,
  APPROVED,
  explainApprovalFailure,
  GONE_BEFORE_APPROVAL,
  type ApprovalOutcome,
} from "./approve-job";
import { withTimeout } from "./create-job-timeout";
import { discardedIn } from "./discarded-sources";
import { isMissingJob } from "./job-detail";

interface State {
  /** The analysis this screen is waiting for. */
  analysis: Analysis | null;
  /** True while the job is read again. */
  checking: boolean;
  /** True while an approval is being saved. */
  approving: boolean;
  /** Why the last approval on this screen was not saved. */
  approval: ApprovalOutcome | null;
  /** Newer than the loaded job. Null when the job is gone, undefined when nothing is newer. */
  latest: JobDetail | null | undefined;
  notice: Notice | null;
  /** The last successful analysis on this screen. Only it has what was discarded. */
  answer: JobAnalysisResponse | null;
  /** The job must be read again before another analysis is offered. */
  mustCheck: boolean;
}

/** Analyzes one job, approves its requirements and keeps its details current. `loaded` is the job as the page read it. */
export function useJobAnalysis(jobId: string, loaded: JobDetail | null | undefined) {
  const { state: auth, api } = useAuth();
  const key =
    auth.status === "signed_in" ? `${auth.user.id}/${auth.workspace?.id}/${jobId}` : jobId;
  const [state, setState] = useState<State>(() => ({
    // Still running from an earlier visit to this page.
    analysis: runningAnalysis(key),
    checking: false,
    approving: false,
    approval: null,
    latest: undefined,
    notice: null,
    answer: null,
    mustCheck: false,
  }));
  const { analysis, checking, approving, approval, latest, notice, answer, mustCheck } = state;
  const detail = latest === undefined ? loaded : latest;

  // State updates wait for a render. This stops a second click before that.
  const busy = useRef(false);
  const isBusy = analysis !== null || checking || approving;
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
    const finish = (result: Pick<State, "latest" | "notice" | "mustCheck">, answer?: JobAnalysisResponse) => {
      if (!current) return;
      setState((old) => ({
        ...old,
        ...result,
        analysis: null,
        checking: false,
        latest: result.latest === undefined ? old.latest : result.latest,
        answer: answer ?? old.answer,
      }));
    };
    const settle = async () => {
      const answer = await analysis.answer;
      if (!current) return;
      if ("detail" in answer) {
        finish(
          { latest: answer.detail, notice: describeResult(answer.detail), mustCheck: false },
          answer.detail,
        );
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
        (signal) =>
          api(endpoints.analyzeJob, { params: { jobId }, signal, ...analysisRequest(detail) }),
        ANALYSIS_TIMEOUT_MS,
      ),
    );
    setState((old) => ({ ...old, analysis: started, notice: null, approval: null }));
  };

  const check = async () => {
    if (busy.current) return;
    busy.current = true;
    setState((old) => ({ ...old, checking: true, notice: null, approval: null }));
    const after = await readJob();
    setState((old) => ({
      ...old,
      checking: false,
      ...(after === undefined
        ? { notice: RELOAD_FAILED, mustCheck: true }
        : { latest: after, notice: after && describeJob(after), mustCheck: false }),
    }));
  };

  /** Only ever called for a recruiter's click. Resolves when the outcome is on the screen. */
  const approve = async (body: ApproveRequirementsBody) => {
    if (busy.current || !detail) return;
    busy.current = true;
    const before = detail;
    setState((old) => ({ ...old, approving: true, notice: null, approval: null }));
    const finish = (result: Partial<State>) =>
      setState((old) => ({ ...old, approving: false, mustCheck: false, ...result }));
    try {
      const approved = await withTimeout(
        (signal) => api(endpoints.approveRequirements, { params: { jobId }, body, signal }),
        APPROVAL_TIMEOUT_MS,
      );
      finish({ latest: approved, notice: APPROVED });
    } catch (error) {
      const failure = explainApprovalFailure(error, body);
      const gone = { latest: null, notice: GONE_BEFORE_APPROVAL };
      if (failure.kind === "missing") return finish(gone);
      // The job tells why it was refused, and whether a lost answer was a success.
      const after = failure.kind === "refused" ? undefined : await readJob();
      if (after === null) return finish(gone);
      finish({ ...(after ? { latest: after } : {}), ...afterApprovalFailure(failure, before, after) });
    }
  };

  const phase = checking ? "checking" : analysis ? "analyzing" : approving ? "approving" : "idle";
  const discarded = answer && detail ? discardedIn(answer, detail) : null;
  return { detail, phase, notice, discarded, mustCheck, approval, analyze, check, approve } as const;
}
