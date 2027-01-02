import { randomUUID } from "node:crypto";
import {
  endpoints,
  type AuditEvent,
  type EvaluationReport,
  type EvidenceLedger,
  type InterviewDetail,
  type InterviewNote,
  type NoteEvidenceResponse,
  type QuestionList,
} from "@hireflow/shared";
import type { PrismaClient } from "../src/generated/prisma/client.js";

const TITLE = "Verification interview";
const REQUIREMENT = "Kubernetes operations";
const NOTE =
  "Deployed two services to a managed Kubernetes cluster last year. Did not manage the cluster itself.";

/**
 * Takes one synthetic candidate from interview questions to approved evidence and a
 * report, through the running API, and compares each step with the database. It keeps
 * the records. Returns the number of failures.
 */
export async function runInterviewCheck(options: {
  prisma: PrismaClient;
  apiUrl: string;
  token: string;
  workspaceSlug: string;
  log: (line: string) => void;
}): Promise<number> {
  const { prisma, apiUrl, token, log } = options;
  let failures = 0;
  const check = (ok: boolean, message: string) => {
    if (!ok) failures += 1;
    log(`${ok ? "PASS" : "FAIL"}  ${message}`);
  };

  const workspace = await prisma.workspace.findUnique({ where: { slug: options.workspaceSlug } });
  const workspaceId = workspace?.id ?? "";
  if (workspace && (await prisma.interviewSession.count({ where: { workspaceId, title: TITLE } })) > 0) {
    log(`The "${TITLE}" is already in this workspace. Nothing was changed.`);
    return 0;
  }
  // A candidate whose resume has nothing for this requirement, so the note fills a real gap.
  const gap =
    workspace &&
    (await prisma.evidenceItem.findFirst({
      where: {
        workspaceId,
        state: "missing",
        requirement: { label: REQUIREMENT, job: { status: "READY" } },
        proposals: { none: {} },
        ledger: { candidate: { status: "READY", email: { endsWith: "@example.com" } } },
      },
      include: { ledger: { include: { candidate: true } } },
      orderBy: { createdAt: "asc" },
    }));
  if (!gap) {
    log(`FAIL  No synthetic candidate has "${REQUIREMENT}" missing. Run npm run supabase:verify-resumes first.`);
    return 1;
  }
  const { jobId, candidateId, candidate } = gap.ledger;
  log(`Workspace: ${workspace.name}. Candidate: ${candidate.displayName}`);

  const call = async <T>(
    method: "GET" | "POST",
    path: string,
    body?: object,
    { auth = true, target = workspaceId }: { auth?: boolean; target?: string } = {},
  ) => {
    const response = await fetch(`${apiUrl}/api/v1${path}`, {
      method,
      headers: {
        "x-workspace-id": target,
        ...(body ? { "content-type": "application/json" } : {}),
        ...(auth ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: (await response.json()) as T };
  };
  const ledger = async () =>
    (await call<EvidenceLedger>("GET", `/jobs/${jobId}/candidates/${candidateId}/ledger`)).body;

  log("\nAccess");
  const request = { jobId, candidateId, title: TITLE };
  check((await call("POST", "/interviews", request, { auth: false })).status === 401, "Without sign-in: 401");
  check(
    (await call("POST", "/interviews", request, { target: randomUUID() })).status === 403,
    "In a workspace the user does not belong to: 403",
  );
  check(
    (await call("POST", "/interviews", { ...request, candidateId: randomUUID() })).status === 404,
    "For an unknown candidate: 404",
  );

  log("\nQuestions");
  const before = await ledger();
  const created = await call<{ id: string }>("POST", "/interviews", request);
  check(created.status === 201, "An interview is created");
  if (created.status !== 201) return failures;
  const path = `/interviews/${created.body.id}`;
  const { questions } = (await call<QuestionList>("POST", `${path}/questions`, {})).body;
  const open = before.items.filter((item) => item.state !== "supported" || item.hasConflict);
  check(
    JSON.stringify(questions.map((item) => item.requirementId).sort()) ===
      JSON.stringify(open.map((item) => item.requirementId).sort()),
    `Each of the ${open.length} open requirements has one question`,
  );
  const question = questions.find((item) => item.requirementId === gap.requirementId);

  log("\nNotes to evidence");
  const note = (
    await call<InterviewNote>("POST", `${path}/notes`, { text: NOTE, questionId: question?.id ?? null })
  ).body;
  check(note.text === NOTE && note.questionId === question?.id, "The note is saved with its question");
  const edited = await prisma.interviewNote
    .update({ where: { id: note.id }, data: { text: "Changed" } })
    .then(() => true, () => false);
  check(!edited, "The database refuses to change a note");
  const { proposals } = (
    await call<NoteEvidenceResponse>("POST", `${path}/evidence-proposals`, { noteIds: [note.id] })
  ).body;
  const [proposal] = proposals;
  check(
    proposals.length === 1 &&
      proposal?.requirementId === gap.requirementId &&
      proposal.origin === "INTERVIEW_UPDATE" &&
      proposal.proposed.sources.every(
        (source) => source.interviewNoteId === note.id && NOTE.includes(source.passage),
      ),
    "The suggestion quotes the note",
  );
  check(JSON.stringify(await ledger()) === JSON.stringify(before), "The ledger has not changed");
  const again = await call<NoteEvidenceResponse>("POST", `${path}/evidence-proposals`, { noteIds: [note.id] });
  check(again.body.proposals.length === proposals.length, "Repeating it adds nothing");
  const approval = await call("POST", `/evidence-proposals/${proposal?.id}/approve`, {});
  const after = await ledger();
  const item = after.items.find((entry) => entry.requirementId === gap.requirementId);
  check(
    approval.status === 200 && after.version === before.version + 1 && item?.revision === 2,
    `Approval changes the ledger from missing to ${item?.state}, as revision 2`,
  );

  log("\nFollow-up and report");
  const followUps = (await call<QuestionList>("POST", `${path}/follow-ups`, { noteIds: [note.id] })).body;
  check(
    followUps.questions.length > 0 &&
      followUps.questions.every((entry) => entry.triggerNoteId === note.id && entry.kind === "FOLLOW_UP"),
    "The follow-up names the note that prompted it",
  );
  const report = await call<EvaluationReport>("POST", `${path}/reports`);
  check(
    report.status === 201 && endpoints.createReport.response.safeParse(report.body).success,
    "A report is saved, with no score or recommendation",
  );
  check(
    report.body.ledgerVersion === after.version &&
      report.body.requirements.every((entry) => {
        const source = after.items.find((other) => other.requirementId === entry.requirementId);
        return source?.state === entry.state && source.summary === entry.summary;
      }),
    "The report matches the approved ledger",
  );
  const detail = (await call<InterviewDetail>("GET", path)).body;
  check(
    detail.session.status === "COMPLETED" && detail.reports[0]?.id === report.body.id,
    "The interview links to its report",
  );

  log("\nAudit history");
  const events = (await call<{ items: AuditEvent[] }>("GET", "/audit-events?limit=8")).body.items;
  check(
    ["INTERVIEW_CREATED", "QUESTIONS_GENERATED", "NOTE_ADDED", "EVIDENCE_PROPOSED", "EVIDENCE_PROPOSAL_APPROVED", "REPORT_GENERATED"].every(
      (action) => events.some((event) => event.action === action),
    ),
    "Every step is in the audit history",
  );
  const written = JSON.stringify(events);
  check(
    !written.includes(candidate.displayName) && !written.includes("Deployed"),
    "Audit events hold no names or quotes",
  );
  return failures;
}
