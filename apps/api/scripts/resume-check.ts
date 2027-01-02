import { createHash } from "node:crypto";
import {
  buildPath,
  endpoints,
  type ApproveProposalResponse,
  type Candidate,
  type CandidateDetail,
  type EndpointContract,
  type EvidenceChangeProposal,
  type EvidenceLedger,
  type EvidenceRevision,
  type MapEvidenceResponse,
  type ResumeUploadResponse,
} from "@hireflow/shared";
import { fixtureIds, requirementFixtures } from "@hireflow/shared/fixtures";
import { evaluationCases } from "../evaluation/cases.js";
import { findPassage } from "../src/documents/locate.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { DOCUMENT_BUCKET, type DocumentStorage } from "../src/services/document-storage.service.js";
import { buildDocx, buildPdf } from "../test/support/documents.js";

interface Options {
  prisma: PrismaClient;
  /** Uses the secret key, to compare stored files with the originals. */
  storage: DocumentStorage;
  apiUrl: string;
  supabaseUrl: string;
  publishableKey: string;
  token: string;
  userId: string;
  workspaceSlug: string;
  log: (line: string) => void;
}

/**
 * Takes three synthetic resumes from upload to approved evidence through the
 * running API, and returns the number of failures. It keeps what it creates, so
 * the records can be used in the demo. Running it again reuses nothing that was
 * already reviewed: it stops when the resumes are already there.
 */
export async function runResumeCheck(options: Options): Promise<number> {
  const { prisma, storage, apiUrl, supabaseUrl, publishableKey, token, userId, log } = options;
  let failures = 0;
  const check = (ok: boolean, message: string) => {
    if (!ok) failures += 1;
    log(`${ok ? "PASS" : "FAIL"}  ${message}`);
  };

  const workspace = await prisma.workspace.findUnique({ where: { slug: options.workspaceSlug } });
  const job =
    workspace &&
    (await prisma.job.findFirst({
      where: { workspaceId: workspace.id, title: "Senior Backend Engineer", status: "READY" },
      include: { requirements: true },
    }));
  if (!workspace || !job) {
    log("FAIL  The workspace or the synthetic job is missing. Run npm run demo:job first.");
    return 1;
  }
  log(`Workspace: ${workspace.name}. Job: ${job.title}`);

  const call = async <T>(
    contract: EndpointContract,
    params: Record<string, string> = {},
    { body, query = "", auth = true }: { body?: object | FormData; query?: string; auth?: boolean } = {},
  ) => {
    const isForm = body instanceof FormData;
    const response = await fetch(`${apiUrl}${buildPath(contract, params)}${query}`, {
      method: contract.method,
      headers: {
        "x-workspace-id": workspace.id,
        ...(auth ? { authorization: `Bearer ${token}` } : {}),
        ...(body && !isForm ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: isForm ? body : JSON.stringify(body) } : {}),
    });
    const json: unknown = await response.json();
    return {
      status: response.status,
      code: (json as { error?: { code: string } }).error?.code,
      valid: contract.response?.safeParse(json).success ?? false,
      body: json as T,
    };
  };

  const files = (
    [
      ["Asha Example", "asha-example.txt"],
      ["Bruno Sample", "bruno-sample.pdf"],
      ["Chitra Placeholder", "chitra-placeholder.docx"],
    ] as const
  ).map(([name, fileName]) => {
    const found = evaluationCases.find((item) => item.name === name);
    if (!found) throw new Error(`No synthetic case for ${name}`);
    const pages = found.pages.map((page) => page.split("\n"));
    const bytes = fileName.endsWith(".pdf")
      ? buildPdf(pages)
      : fileName.endsWith(".docx")
        ? buildDocx(pages.flat())
        : new TextEncoder().encode(found.pages.join("\n"));
    return { name, fileName, bytes, expected: found.expected };
  });
  const formWith = (chosen: { fileName: string; bytes: Uint8Array }[]) => {
    const form = new FormData();
    for (const { fileName, bytes } of chosen) {
      form.append("files", new Blob([Uint8Array.from(bytes)]), fileName);
    }
    return form;
  };
  const jobParams = { jobId: job.id };
  const scan = { fileName: "scan-without-text.pdf", bytes: buildPdf([[]]) };

  log("\nUpload and private storage");
  const anonymous = await call(endpoints.uploadResumes, jobParams, {
    body: formWith(files.slice(0, 1)),
    auth: false,
  });
  check(anonymous.status === 401, "An upload without sign-in is refused: 401");

  const uploaded = await call<ResumeUploadResponse>(endpoints.uploadResumes, jobParams, {
    body: formWith([...files, scan]),
  });
  const results = uploaded.body.results ?? [];
  if (results.some((item) => item.outcome === "REJECTED" && item.reason === "DUPLICATE")) {
    log("STOP  These synthetic resumes are already in this job, so there is nothing new to test.");
    return failures + 1;
  }
  const accepted = results.flatMap((item) => (item.outcome === "ACCEPTED" ? [item] : []));
  check(uploaded.valid && accepted.length === 3, "TXT, PDF and DOCX resumes are accepted");
  const refused = results[3];
  check(
    refused?.outcome === "REJECTED" && refused.reason === "NO_TEXT",
    "A scan without text is refused with a reason",
  );
  if (accepted.length !== 3) return failures;

  const again = await call<ResumeUploadResponse>(endpoints.uploadResumes, jobParams, {
    body: formWith(files),
  });
  check(
    again.body.results?.every((item) => item.outcome === "REJECTED" && item.reason === "DUPLICATE"),
    "Uploading the same files again creates nothing",
  );

  const documents = await prisma.sourceDocument.findMany({
    where: { id: { in: accepted.map((item) => item.document.id) }, workspaceId: workspace.id },
  });
  const documentFor = (candidateId: string) => {
    const document = documents.find((item) => item.candidateId === candidateId);
    if (!document) throw new Error("A document record is missing");
    return document;
  };
  const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  let identical = 0;
  for (const [index, item] of accepted.entries()) {
    const stored = await storage.download(documentFor(item.candidate.id).storagePath);
    const original = files[index];
    if (original && hash(stored) === hash(original.bytes)) identical += 1;
  }
  check(identical === 3, "All three files are in storage, byte for byte");
  check(
    documents.every(
      (item) =>
        item.storagePath === `${workspace.id}/${item.candidateId}/${item.id}` &&
        !item.storagePath.includes(item.fileName),
    ),
    "Storage paths hold only generated IDs, in the workspace's folder",
  );

  const path = documents[0]?.storagePath ?? "";
  const objects = `${supabaseUrl}/storage/v1/object`;
  const attempts: [string, string, Record<string, string>][] = [
    ["a public link", `${objects}/public/${DOCUMENT_BUCKET}/${path}`, {}],
    ["no sign-in", `${objects}/${DOCUMENT_BUCKET}/${path}`, { apikey: publishableKey }],
    [
      "the signed-in user's own token, going around the API",
      `${objects}/authenticated/${DOCUMENT_BUCKET}/${path}`,
      { apikey: publishableKey, authorization: `Bearer ${token}` },
    ],
  ];
  for (const [name, url, headers] of attempts) {
    const response = await fetch(url, { headers });
    await response.arrayBuffer();
    check(!response.ok, `A file cannot be read with ${name}: ${response.status}`);
  }
  const table = await fetch(`${supabaseUrl}/rest/v1/candidates?select=id`, {
    headers: { apikey: publishableKey, authorization: `Bearer ${token}` },
  });
  const rows = (await table.text()).trim();
  check(!table.ok || rows === "[]", "Candidates cannot be read from Supabase directly");

  log("\nReading resumes (mock AI)");
  const [asha, bruno, chitra] = accepted.map((item) => item.candidate) as [
    Candidate,
    Candidate,
    Candidate,
  ];
  // Puts the new synthetic candidate in the state that a failed run leaves behind.
  await prisma.candidate.update({ where: { id: asha.id }, data: { status: "FAILED" } });
  await prisma.sourceDocument.update({
    where: { id: documentFor(asha.id).id },
    data: { status: "FAILED" },
  });
  const process = (candidateId: string) =>
    call<CandidateDetail>(endpoints.processCandidate, { candidateId });
  const retried = await process(asha.id);
  check(retried.body.candidate?.status === "READY", "A failed reading succeeds when tried again");
  const both = await Promise.all([process(bruno.id), process(bruno.id)]);
  check(
    both.some((item) => item.status === 200) &&
      both.every((item) => item.status === 200 || item.code === "CONFLICT"),
    "Two requests at once do not run twice",
  );
  const third = await process(chitra.id);
  const details = [retried, await process(bruno.id), third];
  check(
    details.every((item, index) => item.valid && item.body.candidate.displayName === files[index]?.name),
    "Each profile has the right name from its own resume",
  );
  const runs = await prisma.auditEvent.count({
    where: { action: "CANDIDATE_UPDATED", entityId: { in: [asha.id, bruno.id, chitra.id] } },
  });
  check(runs === 3, "Each resume was read exactly once");

  log("\nMapping evidence (mock AI)");
  // The saved job has its own requirement IDs, so match them by label.
  const keyOf = new Map(
    job.requirements.map((saved) => {
      const fixture = requirementFixtures.find((item) => item.label === saved.label);
      const key = Object.entries(fixtureIds.requirements).find(([, id]) => id === fixture?.id)?.[0];
      return [saved.id, key as keyof (typeof files)[number]["expected"] | undefined];
    }),
  );
  const mapped: { proposals: EvidenceChangeProposal[]; ledger: EvidenceLedger }[] = [];
  for (const [index, candidate] of [asha, bruno, chitra].entries()) {
    const params = { ...jobParams, candidateId: candidate.id };
    const first = await call<MapEvidenceResponse>(endpoints.mapEvidence, params);
    const second = await call<MapEvidenceResponse>(endpoints.mapEvidence, params);
    const file = files[index];
    const suggested = new Map(
      first.body.proposals?.map((item) => [keyOf.get(item.requirementId), item.proposed.state]),
    );
    check(
      first.valid &&
        Object.entries(file?.expected ?? {}).every(
          ([key, state]) => (suggested.get(key as never) ?? "missing") === state,
        ),
      `${file?.name}: suggestions match what the resume supports`,
    );
    check(
      first.body.ledger?.version === 1 &&
        first.body.ledger.items.every((item) => item.state === "missing"),
      `${file?.name}: the approved ledger is unchanged`,
    );
    check(
      second.body.proposals?.length === first.body.proposals?.length,
      `${file?.name}: mapping again adds no duplicates`,
    );
    mapped.push(first.body);
  }
  const sources = mapped.flatMap((item) => item.proposals.flatMap((entry) => entry.proposed.sources));
  const textOf = new Map(documents.map((item) => [item.id, item.extractedText ?? ""]));
  check(
    sources.length > 0 &&
      sources.every(
        (item) => findPassage(textOf.get(item.sourceDocumentId ?? "") ?? "", item.passage) !== null,
      ),
    `All ${sources.length} source passages are in the stored resumes`,
  );
  const pdfId = documentFor(bruno.id).id;
  check(
    sources.every((item) => (item.page !== null) === (item.sourceDocumentId === pdfId)),
    "Only the PDF has page numbers",
  );

  log("\nReview");
  const [toApprove, toReject] = mapped[1]?.proposals ?? [];
  if (!toApprove || !toReject) return failures + 1;
  const reviewed = (contract: EndpointContract, proposal: EvidenceChangeProposal, explanation: string) =>
    call<ApproveProposalResponse>(contract, { proposalId: proposal.id }, { body: { explanation } });
  const approved = await reviewed(endpoints.approveEvidenceProposal, toApprove, "Synthetic check");
  check(
    approved.status === 200 && approved.body.proposal.reviewerId === userId,
    "Approval works, and the reviewer is the signed-in user",
  );
  const rejected = await reviewed(endpoints.rejectEvidenceProposal, toReject, "Synthetic check");
  check(rejected.status === 200, "Rejection works");
  const repeat = await reviewed(endpoints.approveEvidenceProposal, toApprove, "Again");
  check(repeat.code === "PROPOSAL_ALREADY_REVIEWED", "Approving twice is refused: 409");

  const brunoParams = { ...jobParams, candidateId: bruno.id };
  const ledger = await call<EvidenceLedger>(endpoints.getLedger, brunoParams);
  const stateOf = (proposal: EvidenceChangeProposal) =>
    ledger.body.items.find((item) => item.id === proposal.evidenceItemId)?.state;
  check(
    ledger.body.version === 2 &&
      stateOf(toApprove) === toApprove.proposed.state &&
      stateOf(toReject) === "missing",
    "Only the approved suggestion changed the ledger",
  );
  const remapped = await call<MapEvidenceResponse>(endpoints.mapEvidence, brunoParams);
  check(
    remapped.body.proposals?.length === (mapped[1]?.proposals.length ?? 0) - 2,
    "Neither reviewed suggestion comes back",
  );

  const history = await call<{ revisions: EvidenceRevision[] }>(endpoints.getEvidenceHistory, {
    evidenceItemId: toApprove.evidenceItemId,
  });
  check(
    history.body.revisions?.length === 2 &&
      history.body.revisions[0]?.state === "missing" &&
      history.body.revisions[1]?.proposalId === toApprove.id &&
      history.body.revisions[1]?.approvedBy === userId,
    "History keeps both versions and names the approver",
  );
  const related = [
    ...[asha, bruno, chitra].map((item) => item.id),
    ...documents.map((item) => item.id),
    ...mapped.flatMap((item) => [item.ledger.id, ...item.proposals.map((entry) => entry.id)]),
  ];
  const events = await prisma.auditEvent.findMany({ where: { entityId: { in: related } } });
  const actions = new Set(events.map((event) => event.action));
  check(
    (
      [
        "CANDIDATE_CREATED",
        "DOCUMENT_UPLOADED",
        "LEDGER_CREATED",
        "CANDIDATE_UPDATED",
        "EVIDENCE_PROPOSED",
        "EVIDENCE_PROPOSAL_APPROVED",
        "EVIDENCE_PROPOSAL_REJECTED",
      ] as const
    ).every((action) => actions.has(action)),
    "Every step has an audit event",
  );
  const written = JSON.stringify(events);
  check(
    files.every((file) => !written.includes(file.name) && !written.includes(file.fileName)),
    "Audit events hold no candidate names or file names",
  );

  log(
    `\nKEPT  1 job, 3 synthetic candidates and files, ${sources.length} source passages, ${mapped.flatMap((item) => item.proposals).length} proposals, ${events.length} audit events`,
  );
  return failures;
}
