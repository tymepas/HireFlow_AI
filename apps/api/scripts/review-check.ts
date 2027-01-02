import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { buildPath, endpoints, type CurrentUser, type EndpointContract } from "@hireflow/shared";
import {
  candidateFixture,
  jobFixture,
  requirementFixtures,
  resumeDocumentFixture,
  resumeProposalFixtures,
  resumeText,
} from "@hireflow/shared/fixtures";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { verifyPassages } from "../src/services/source-verification.service.js";

/** The Asha Example job, resume and empty ledger, with new IDs. */
async function createScenario(prisma: PrismaClient, workspaceId: string) {
  const id = { job: randomUUID(), candidate: randomUUID(), document: randomUUID(), ledger: randomUUID() };
  const requirementIds = new Map(requirementFixtures.map((item) => [item.id, randomUUID()]));
  const now = new Date();
  const stamps = { createdAt: now, updatedAt: now };
  const { profile: _profile, ...candidate } = candidateFixture;
  await prisma.$transaction([
    prisma.job.create({ data: { ...jobFixture, ...stamps, id: id.job, workspaceId } }),
    prisma.jobRequirement.createMany({
      data: requirementFixtures.map((item) => ({
        ...item,
        ...stamps,
        id: requirementIds.get(item.id) ?? "",
        jobId: id.job,
        workspaceId,
      })),
    }),
    prisma.candidate.create({ data: { ...candidate, ...stamps, id: id.candidate, workspaceId } }),
    prisma.sourceDocument.create({
      data: {
        ...resumeDocumentFixture,
        ...stamps,
        id: id.document,
        candidateId: id.candidate,
        workspaceId,
        // A label only. No file is uploaded.
        storagePath: `synthetic/${id.document}`,
        extractedText: resumeText,
      },
    }),
    prisma.evidenceLedger.create({
      data: { id: id.ledger, workspaceId, jobId: id.job, candidateId: id.candidate },
    }),
  ]);

  const items = new Map<string, { id: string; requirementId: string }>();
  for (const [fixtureId, requirementId] of requirementIds) {
    const evidence = { state: "missing", summary: "No evidence has been approved yet." } as const;
    const item = await prisma.evidenceItem.create({
      data: { ...evidence, workspaceId, ledgerId: id.ledger, candidateId: id.candidate, requirementId },
    });
    await prisma.evidenceRevision.create({
      data: {
        ...evidence,
        workspaceId,
        evidenceItemId: item.id,
        revision: 1,
        origin: "LEDGER_CREATED",
        reason: "Ledger created",
      },
    });
    items.set(fixtureId, { id: item.id, requirementId });
  }

  /** Saves a proposal the way the evidence service will: verified passages only. */
  const propose = async (index: number, reason: string) => {
    const fixture = resumeProposalFixtures[index];
    const item = fixture && items.get(fixture.requirementId);
    if (!fixture || !item) throw new Error("Unknown fixture");
    const passages = fixture.proposed.sources.map((source) => ({
      sourceType: "resume" as const,
      sourceDocumentId: id.document,
      interviewNoteId: null,
      page: source.page,
      section: source.section,
      passage: source.passage,
    }));
    const { rejected } = verifyPassages(passages, new Map([[id.document, resumeText]]));
    if (rejected.length > 0) throw new Error("A synthetic passage is not in the resume");
    const references = passages.map((passage) => ({
      ...passage,
      id: randomUUID(),
      workspaceId,
      candidateId: id.candidate,
      requirementId: item.requirementId,
    }));
    await prisma.sourceReference.createMany({ data: references });
    const { state, summary, hasConflict, conflictExplanation } = fixture.proposed;
    const proposal = await prisma.evidenceChangeProposal.create({
      data: {
        workspaceId,
        ledgerId: id.ledger,
        evidenceItemId: item.id,
        candidateId: id.candidate,
        requirementId: item.requirementId,
        baseRevision: 1,
        baseLedgerVersion: 1,
        existingState: "missing",
        proposedState: state,
        proposedSummary: summary,
        proposedHasConflict: hasConflict,
        proposedConflictExplanation: conflictExplanation,
        sourceReferenceIds: references.map((reference) => reference.id),
        reason,
        origin: "RESUME_MAPPING",
      },
    });
    return { id: proposal.id, itemId: item.id, state };
  };

  /** Everything a review could change. */
  const snapshot = async () =>
    JSON.stringify([
      await prisma.evidenceLedger.findUniqueOrThrow({ where: { id: id.ledger } }),
      await prisma.evidenceItem.findMany({ where: { ledgerId: id.ledger }, orderBy: { id: "asc" } }),
      await prisma.evidenceRevision.count({ where: { evidenceItem: { ledgerId: id.ledger } } }),
    ]);
  return { ...id, propose, snapshot };
}

/** The few response fields this check looks at. */
interface Reply {
  error?: { code: string };
  aiMode?: string;
  databaseConfigured?: boolean;
  items?: unknown[];
  proposal?: { reviewerId: string };
  reviewStatus?: string;
}
interface Call {
  params?: Record<string, string>;
  query?: string;
  workspaceId?: string;
  body?: object;
  authorization?: string | null;
}

/** Runs every check and returns the number of failures. See verify-review.ts. */
export async function runReviewCheck(options: {
  prisma: PrismaClient;
  apiUrl: string;
  token: string;
  userId: string;
  log: (line: string) => void;
}): Promise<number> {
  const { prisma, apiUrl, token, userId, log } = options;
  let failures = 0;
  const check = (ok: boolean, message: string) => {
    if (!ok) failures += 1;
    log(`${ok ? "PASS" : "FAIL"}  ${message}`);
  };

  async function call(
    contract: EndpointContract,
    { params, query = "", workspaceId, body, authorization = `Bearer ${token}` }: Call = {},
  ) {
    const response = await fetch(`${apiUrl}${buildPath(contract, params)}${query}`, {
      method: contract.method,
      headers: {
        ...(authorization ? { authorization } : {}),
        ...(workspaceId ? { "x-workspace-id": workspaceId } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await response.json()) as Reply;
    return { status: response.status, code: json.error?.code, json };
  }

  const approve = endpoints.approveEvidenceProposal;
  const reject = endpoints.rejectEvidenceProposal;
  const created: { jobs: string[]; candidates: string[]; otherWorkspace?: string } = {
    jobs: [],
    candidates: [],
  };
  const proposalIds: string[] = [];

  try {
    const health = await call(endpoints.getHealth, { authorization: null });
    check(
      health.json.aiMode === "mock" && health.json.databaseConfigured === true,
      "The API is running in mock mode with a database",
    );
    const me = await call(endpoints.getCurrentUser);
    const { user, workspaces } = me.json as unknown as CurrentUser;
    const workspaceId = workspaces?.[0]?.id;
    check(me.status === 200 && user.id === userId, "The API recognises the signed-in user");
    if (!workspaceId) throw new Error("This user has no workspace. Run npm run access:grant first.");

    const scenario = await createScenario(prisma, workspaceId);
    created.jobs.push(scenario.job);
    created.candidates.push(scenario.candidate);
    const first = await scenario.propose(0, "Found in the resume");
    const stale = await scenario.propose(0, "Second suggestion for the same requirement");
    const raced = await scenario.propose(1, "Found in the resume");
    const declined = await scenario.propose(3, "Found in the resume");
    proposalIds.push(first.id, stale.id, raced.id, declined.id);

    // A workspace the user does not belong to.
    const other = await prisma.workspace.create({
      data: { name: "Synthetic access check", slug: `access-check-${randomUUID().slice(0, 8)}` },
    });
    created.otherWorkspace = other.id;
    const foreignScenario = await createScenario(prisma, other.id);
    const foreign = await foreignScenario.propose(0, "Found in the resume");
    const foreignBefore = await foreignScenario.snapshot();

    const before = await scenario.snapshot();
    const open = await call(endpoints.listEvidenceProposals, {
      workspaceId,
      query: `?candidateId=${scenario.candidate}&reviewStatus=proposed`,
    });
    check(open.json.items?.length === 4, "The API lists the open proposals with their sources");

    log("\nReviews that must be refused");
    const request = { params: { proposalId: first.id }, workspaceId, body: {} };
    const anonymous = await call(approve, { ...request, authorization: null });
    check(anonymous.status === 401, "No sign-in: 401");
    const [head, payload] = token.split(".");
    const forged = await call(approve, { ...request, authorization: `Bearer ${head}.${payload}.AAAA` });
    check(forged.status === 401, "A token with a forged signature: 401");
    const named = await call(approve, { ...request, body: { reviewerId: randomUUID() } });
    check(named.status === 400, "A request that names its own reviewer: 400");
    const foreignCall = { params: { proposalId: foreign.id }, body: {} };
    for (const contract of [approve, reject]) {
      const denied = await call(contract, { ...foreignCall, workspaceId: other.id });
      check(denied.code === "FORBIDDEN", `${contract.path.split("/").at(-1)} in another workspace: 403`);
      const hidden = await call(contract, { ...foreignCall, workspaceId });
      check(hidden.status === 404, `${contract.path.split("/").at(-1)} reaching across workspaces: 404`);
    }
    check((await scenario.snapshot()) === before, "The approved ledger is unchanged before approval");
    check((await foreignScenario.snapshot()) === foreignBefore, "The other workspace is unchanged");

    log("\nApproval");
    const approved = await call(approve, { ...request, body: { explanation: "Synthetic check" } });
    check(approved.status === 200, "The signed-in user can approve");
    check(approved.json.proposal?.reviewerId === user.id, "The reviewer is the signed-in user");
    const item = await prisma.evidenceItem.findUniqueOrThrow({ where: { id: first.itemId } });
    check(item.state === first.state && item.revision === 2, "The ledger item has the approved evidence");
    const history = await prisma.evidenceRevision.findMany({
      where: { evidenceItemId: first.itemId },
      orderBy: { revision: "asc" },
    });
    check(
      history.length === 2 &&
        history[0]?.state === "missing" &&
        history[1]?.proposalId === first.id &&
        history[1]?.approvedBy === user.id,
      "History keeps the earlier revision and names the proposal and approver",
    );
    const event = await prisma.auditEvent.findFirst({ where: { entityId: first.id } });
    check(
      event?.action === "EVIDENCE_PROPOSAL_APPROVED" && event.actorId === user.id,
      "An audit event names the approver",
    );

    log("\nDuplicate and stale reviews");
    const afterApproval = await scenario.snapshot();
    const again = await call(approve, request);
    check(again.code === "PROPOSAL_ALREADY_REVIEWED", "Approving twice: 409");
    const undo = await call(reject, request);
    check(undo.code === "PROPOSAL_ALREADY_REVIEWED", "Rejecting after approval: 409");
    const staleCall = { params: { proposalId: stale.id }, workspaceId, body: {} };
    const outdated = await call(approve, staleCall);
    check(outdated.code === "PROPOSAL_STALE", "Approving a stale proposal: 409");
    const stillOpen = await call(endpoints.getEvidenceProposal, {
      params: staleCall.params,
      workspaceId,
    });
    check(stillOpen.json.reviewStatus === "proposed", "The stale proposal stays open");
    check((await call(reject, staleCall)).status === 200, "The stale proposal can be rejected");
    const decline = { params: { proposalId: declined.id }, workspaceId, body: {} };
    check((await call(reject, decline)).status === 200, "Another proposal can be rejected");
    check((await scenario.snapshot()) === afterApproval, "None of these changed the ledger");

    const race = { params: { proposalId: raced.id }, workspaceId, body: {} };
    const results = await Promise.all([call(approve, race), call(approve, race), call(approve, race)]);
    check(
      results.filter(({ status }) => status === 200).length === 1 &&
        results.filter(({ code }) => code === "PROPOSAL_ALREADY_REVIEWED").length === 2,
      "Of three simultaneous approvals, exactly one succeeds",
    );
    const ledger = await prisma.evidenceLedger.findUniqueOrThrow({ where: { id: scenario.ledger } });
    check(ledger.version === 3, "The ledger version counts exactly two approvals");

    // Last, because it makes the database raise an error.
    const bypass = await prisma.evidenceItem
      .update({ where: { id: first.itemId }, data: { summary: "Changed without review" } })
      .then(
        () => false,
        (error: unknown) => String(error).includes("need an approved proposal"),
      );
    check(bypass, "The database refuses a ledger change without an approved proposal");
  } catch (error) {
    failures += 1;
    // Prisma messages can include connection details, so only known messages are shown.
    log(`FAIL  Stopped early: ${error instanceof Error && error.constructor === Error ? error.message : "unexpected error"}`);
  }

  // Runs whatever happened above. Each step is retried, because a dropped
  // connection must not leave synthetic records behind.
  log("\nCleaning up");
  const cleanUp = async (what: string, step: () => Promise<unknown>) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await step();
        return;
      } catch {
        if (attempt === 4) {
          check(false, `Could not delete the synthetic ${what}`);
          return;
        }
        await sleep(attempt * 500);
      }
    }
  };
  const { jobs, candidates, otherWorkspace } = created;
  await cleanUp(`candidates ${candidates.join(", ")}`, () =>
    prisma.candidate.deleteMany({ where: { id: { in: candidates } } }),
  );
  await cleanUp(`jobs ${jobs.join(", ")}`, () =>
    prisma.job.deleteMany({ where: { id: { in: jobs } } }),
  );
  if (otherWorkspace) {
    await cleanUp(`workspace ${otherWorkspace}`, async () => {
      // Refused reviews write no audit events. If one exists, keep the workspace.
      if ((await prisma.auditEvent.count({ where: { workspaceId: otherWorkspace } })) > 0) {
        check(false, "The synthetic workspace was kept because it has audit events");
      } else {
        await prisma.workspace.deleteMany({ where: { id: otherWorkspace } });
      }
    });
  }
  await cleanUp("records (could not confirm)", async () => {
    const left =
      (await prisma.candidate.count({ where: { id: { in: candidates } } })) +
      (await prisma.job.count({ where: { id: { in: jobs } } })) +
      (await prisma.evidenceChangeProposal.count({ where: { id: { in: proposalIds } } }));
    check(left === 0, "The synthetic job, candidate, evidence and proposals are deleted");
    const kept = await prisma.auditEvent.count({ where: { entityId: { in: proposalIds } } });
    log(`KEPT  ${kept} audit events, which hold no candidate data`);
  });
  return failures;
}
