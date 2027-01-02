import {
  buildPath,
  endpoints,
  MAX_DOCUMENT_BYTES,
  type CandidateDetail,
  type EndpointContract,
  type MapEvidenceResponse,
  type ResumeUploadResponse,
} from "@hireflow/shared";
import { fixtureIds, jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import nodeProcess from "node:process";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { evaluationCases } from "../evaluation/cases.js";
import { MockProvider } from "../src/ai/mock.provider.js";
import type { AiProvider, StructuredRequest, StructuredResult } from "../src/ai/provider.js";
import { AppError } from "../src/utils/errors.js";
import { testApp, testBackend } from "./helpers.js";
import { startTestDatabase, type TestDatabase } from "./support/database.js";
import { buildCompressedPdf, buildDocx, buildPdf } from "./support/documents.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

/** The path from an uploaded file to approved evidence, over HTTP. */
class ScriptedProvider implements AiProvider {
  readonly mode = "mock";
  /** Used instead of the mock for the next calls, in order. */
  script: ((request: StructuredRequest<unknown>) => unknown)[] = [];
  calls = 0;
  private readonly mock = new MockProvider();

  async generateStructured<T>(input: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls += 1;
    const next = this.script.shift();
    if (!next) return this.mock.generateStructured(input);
    const parsed = input.schema.safeParse(await next(input as StructuredRequest<unknown>));
    if (!parsed.success) throw new AppError("AI_INVALID_OUTPUT", "Unexpected answer");
    return {
      data: parsed.data,
      meta: { mode: "mock", model: "scripted", inputTokens: 0, outputTokens: 0 },
    };
  }
}

const provider = new ScriptedProvider();
let supabase: FakeSupabase;
let database: TestDatabase;
let app: ReturnType<typeof testApp>["app"];
let logs: string[];

beforeAll(async () => {
  [supabase, database] = await Promise.all([startFakeSupabase([]), startTestDatabase()]);
  ({ app, logs } = testApp({ backend: testBackend(database.prisma, supabase.url, provider) }));
}, 60_000);

const { workspace, otherWorkspace, job } = fixtureIds;
beforeEach(async () => {
  provider.script = [];
  provider.calls = 0;
  supabase.files.clear();
  supabase.state.storageAvailable = true;
  await database.db.exec("TRUNCATE workspaces CASCADE");
  const { prisma } = database;
  await prisma.workspace.createMany({
    data: [
      { id: workspace, name: "Demo", slug: "demo" },
      { id: otherWorkspace, name: "Other", slug: "other" },
    ],
  });
  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: workspace, userId: testUsers.recruiter.id },
      { workspaceId: otherWorkspace, userId: testUsers.outsider.id },
    ],
  });
  await prisma.job.create({ data: jobFixture });
  await prisma.jobRequirement.createMany({ data: requirementFixtures });
});

afterAll(async () => {
  await Promise.all([supabase?.stop(), database?.stop()]);
});

type User = { id: string; email: string };
const as = async (user: User = testUsers.recruiter, workspaceId: string = workspace) => ({
  Authorization: `Bearer ${await supabase.signToken({ sub: user.id, email: user.email })}`,
  "x-workspace-id": workspaceId,
});
const call = async (
  contract: EndpointContract,
  params: Record<string, string> = {},
  headers?: Record<string, string>,
) => {
  const method = contract.method.toLowerCase() as "get" | "post" | "delete";
  const auth = headers ?? (await as());
  const response = await request(app)[method](buildPath(contract, params)).set(auth);
  return response;
};

interface TestFile {
  name: string;
  bytes: Uint8Array;
}
const upload = async (
  files: TestFile[],
  { jobId = job as string, headers = undefined as Record<string, string> | undefined } = {},
) => {
  const pending = request(app)
    .post(buildPath(endpoints.uploadResumes, { jobId }))
    .set(headers ?? (await as()));
  for (const { name, bytes } of files) pending.attach("files", Buffer.from(bytes), name);
  return pending;
};
const results = (body: unknown) => (body as ResumeUploadResponse).results;

const pagesOf = (name: string) => {
  const found = evaluationCases.find((item) => item.name === name);
  if (!found) throw new Error(name);
  return found.pages.map((page) => page.split("\n"));
};
const asha = { name: "asha.txt", bytes: new TextEncoder().encode(pagesOf("Asha Example").flat().join("\n")) };
const bruno = { name: "bruno.pdf", bytes: buildPdf(pagesOf("Bruno Sample")) };
const chitra = { name: "chitra.docx", bytes: buildDocx(pagesOf("Chitra Placeholder").flat()) };

/** Uploads one file and returns the new candidate's ID. */
const addCandidate = async (file: TestFile) => {
  const [result] = results((await upload([file])).body);
  if (result?.outcome !== "ACCEPTED") throw new Error(`Rejected: ${JSON.stringify(result)}`);
  return result.candidate.id;
};
const process = (candidateId: string) => call(endpoints.processCandidate, { candidateId });
const map = (candidateId: string) => call(endpoints.mapEvidence, { jobId: job, candidateId });

describe("the whole workflow", () => {
  it.each([
    ["PDF", bruno, "Bruno Sample"],
    ["DOCX", chitra, "Chitra Placeholder"],
    ["TXT", asha, "Asha Example"],
  ])("goes from a %s resume to approved evidence", async (_type, file, name) => {
    const expected = evaluationCases.find((item) => item.name === name)?.expected;

    // Upload: the file is private, and the ledger starts with everything missing.
    const uploaded = await upload([file]);
    expect(uploaded.status).toBe(201);
    expect(endpoints.uploadResumes.response.safeParse(uploaded.body).success).toBe(true);
    const [result] = results(uploaded.body);
    if (result?.outcome !== "ACCEPTED") throw new Error("Rejected");
    const candidateId = result.candidate.id;
    expect(result.candidate.status).toBe("PROCESSING");
    expect(JSON.stringify(uploaded.body)).not.toMatch(/storagePath|extractedText/);
    expect([...supabase.files.keys()]).toEqual([
      `${workspace}/${candidateId}/${result.document.id}`,
    ]);

    // Resume Intelligence.
    const processed = await process(candidateId);
    expect(processed.status).toBe(200);
    const detail = processed.body as CandidateDetail;
    expect(endpoints.processCandidate.response.safeParse(detail).success).toBe(true);
    expect(detail.candidate).toMatchObject({ status: "READY", displayName: name });
    expect(detail.jobs).toEqual([{ jobId: job, title: jobFixture.title }]);

    // Evidence Mapping: proposals only, and the approved ledger is untouched.
    const mapped = await map(candidateId);
    expect(mapped.status).toBe(200);
    const { ledger, proposals, discarded } = mapped.body as MapEvidenceResponse;
    expect(endpoints.mapEvidence.response.safeParse(mapped.body).success).toBe(true);
    expect(ledger.version).toBe(1);
    expect(ledger.items.every((item) => item.state === "missing")).toBe(true);
    expect(discarded).toBe(0);
    expect(proposals.every((proposal) => proposal.reviewStatus === "proposed")).toBe(true);
    for (const source of proposals.flatMap((proposal) => proposal.proposed.sources)) {
      expect(source.page === null).toBe(file.name !== "bruno.pdf");
      expect(source.section).toBeTruthy();
    }

    // A person approves each one.
    for (const proposal of proposals) {
      const approved = await request(app)
        .post(buildPath(endpoints.approveEvidenceProposal, { proposalId: proposal.id }))
        .set(await as())
        .send({});
      expect(approved.status).toBe(200);
      expect(approved.body.proposal.reviewerId).toBe(testUsers.recruiter.id);
    }
    const final = await call(endpoints.getLedger, { jobId: job, candidateId });
    const states = Object.fromEntries(
      Object.entries(fixtureIds.requirements).map(([key, id]) => [
        key,
        final.body.items.find((item: { requirementId: string }) => item.requirementId === id)?.state,
      ]),
    );
    expect(states).toEqual(expected);
    expect(final.body.version).toBe(1 + proposals.length);

    // History and audit.
    const changed = proposals[0];
    const history = await call(endpoints.getEvidenceHistory, {
      evidenceItemId: changed?.evidenceItemId ?? "",
    });
    expect(history.body.revisions).toMatchObject([
      { revision: 1, state: "missing", approvedBy: null },
      { revision: 2, proposalId: changed?.id, approvedBy: testUsers.recruiter.id },
    ]);
    const events = await database.prisma.auditEvent.findMany({ orderBy: { createdAt: "asc" } });
    const actions = events.map((event) => event.action);
    for (const action of [
      "CANDIDATE_CREATED",
      "DOCUMENT_UPLOADED",
      "LEDGER_CREATED",
      "CANDIDATE_UPDATED",
      "EVIDENCE_PROPOSED",
      "EVIDENCE_PROPOSAL_APPROVED",
    ]) {
      expect(actions).toContain(action);
    }
    // Personal data never reaches the audit log or the server log.
    const written = JSON.stringify(events) + logs.join("");
    expect(written).not.toContain(name.split(" ")[0]);
    expect(written).not.toContain(file.name);

    // Mapping again finds nothing new to propose.
    const again = (await map(candidateId)).body as MapEvidenceResponse;
    expect(again.proposals).toEqual([]);
  });
});

describe("uploads", () => {
  it("handle good and bad files in one request independently", async () => {
    const res = await upload([
      asha,
      { name: "virus.exe", bytes: new TextEncoder().encode("MZ") },
      { name: "empty.pdf", bytes: new Uint8Array() },
      { name: "broken.docx", bytes: chitra.bytes.slice(0, 200) },
      { name: "scan.pdf", bytes: buildPdf([[]]) },
      { name: "locked.pdf", bytes: buildPdf([["x"]], { encrypted: true }) },
      { name: "huge.txt", bytes: new Uint8Array(MAX_DOCUMENT_BYTES + 1).fill(65) },
      bruno,
    ]);
    expect(res.status).toBe(201);
    expect(
      results(res.body).map((item) => (item.outcome === "REJECTED" ? item.reason : item.outcome)),
    ).toEqual([
      "ACCEPTED",
      "UNSUPPORTED_TYPE",
      "EMPTY",
      "CORRUPTED",
      "NO_TEXT",
      "ENCRYPTED",
      "TOO_LARGE",
      "ACCEPTED",
    ]);
    expect(await database.prisma.candidate.count()).toBe(2);
    expect(supabase.files.size).toBe(2);
  });

  it("accept a file of exactly the maximum size", async () => {
    // Mostly an image that is never read, so the text itself stays short.
    const image = crypto.getRandomValues(new Uint8Array(60_000));
    const big = buildDocx(pagesOf("Asha Example").flat(), { "word/media/a.png": image });
    expect(results((await upload([{ name: "a.docx", bytes: big }])).body)[0]?.outcome).toBe("ACCEPTED");
    const text = new Uint8Array(MAX_DOCUMENT_BYTES).fill(65);
    expect(results((await upload([{ name: "a.txt", bytes: text }])).body)[0]).toMatchObject({
      reason: "TOO_LONG",
    });
  });

  it("accept good files while a hostile one is stopped, and keep answering", async () => {
    // 200 MB of drawing in 408 KB. The reader is stopped when it uses too much memory.
    const hostile = buildCompressedPdf("0 0 m 1 1 l S ".repeat((200 * 1024 * 1024) / 14));
    let finished = false;
    const pending = Promise.all([
      upload([{ name: "hostile.pdf", bytes: hostile }, asha]),
      upload([bruno]),
      upload([chitra]),
    ]).finally(() => (finished = true));
    const waits: number[] = [];
    while (!finished) {
      const startedAt = performance.now();
      expect((await call(endpoints.getHealth)).status).toBe(200);
      waits.push(performance.now() - startedAt);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const outcomes = (await pending).flatMap((response) =>
      results(response.body).map((item) => (item.outcome === "REJECTED" ? item.reason : item.outcome)),
    );
    expect(outcomes).toEqual(["TOO_LONG", "ACCEPTED", "ACCEPTED", "ACCEPTED"]);
    expect(Math.max(...waits)).toBeLessThan(1_500);
    expect(await database.prisma.candidate.count()).toBe(3);
  }, 30_000);

  it("say that the server is busy when too many documents are waiting", async () => {
    const files = Array.from({ length: 11 }, (_, i) => ({ name: `${i}.pdf`, bytes: buildPdf([[`Person ${i}`]]) }));
    const responses = await Promise.all(files.map((file) => upload([file])));
    expect(responses.every((response) => response.status === 201)).toBe(true);
    const outcomes = responses.flatMap((response) =>
      results(response.body).map((item) => (item.outcome === "REJECTED" ? item.reason : item.outcome)),
    );
    const busy = outcomes.filter((outcome) => outcome === "BUSY").length;
    expect(busy).toBeGreaterThan(0);
    expect(outcomes.filter((outcome) => outcome === "ACCEPTED")).toHaveLength(11 - busy);
    expect(await database.prisma.candidate.count()).toBe(11 - busy);
    expect(supabase.files.size).toBe(11 - busy);
    expect(logs.join("")).toContain("Too many documents are waiting");
  }, 30_000);

  it("do not create a second candidate for the same file", async () => {
    const id = await addCandidate(asha);
    expect(results((await upload([{ ...asha, name: "copy.txt" }])).body)[0]).toMatchObject({
      outcome: "REJECTED",
      reason: "DUPLICATE",
    });
    // For another job, the same candidate gets a second ledger.
    const second = await database.prisma.job.create({
      data: { ...jobFixture, id: fixtureIds.ledger, title: "Another job" },
    });
    const { id: _id, ...requirement } = requirementFixtures[0] ?? {};
    await database.prisma.jobRequirement.create({
      data: { ...(requirement as (typeof requirementFixtures)[number]), id: fixtureIds.session, jobId: second.id },
    });
    const [result] = results((await upload([asha], { jobId: second.id })).body);
    expect(result).toMatchObject({ outcome: "ACCEPTED", candidate: { id } });
    expect(await database.prisma.evidenceLedger.count()).toBe(2);
    expect(supabase.files.size).toBe(1);
  });

  it("leave nothing behind when storage fails", async () => {
    supabase.state.storageAvailable = false;
    expect(results((await upload([asha])).body)[0]).toMatchObject({ reason: "STORAGE_FAILED" });
    expect(await database.prisma.candidate.count()).toBe(0);
    expect(supabase.files.size).toBe(0);
    supabase.state.storageAvailable = true;
    expect(results((await upload([asha])).body)[0]?.outcome).toBe("ACCEPTED");
  });

  it("remove the stored file when the database save fails", async () => {
    await database.db.exec("ALTER TABLE candidates ADD CONSTRAINT test_block CHECK (false) NOT VALID");
    try {
      expect((await upload([asha])).status).toBe(500);
    } finally {
      await database.db.exec("ALTER TABLE candidates DROP CONSTRAINT test_block");
    }
    expect(supabase.files.size).toBe(0);
  });

  it("refuse requests that are not a valid upload", async () => {
    const post = async () =>
      request(app)
        .post(buildPath(endpoints.uploadResumes, { jobId: job }))
        .set(await as());
    expect((await (await post()).body).error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    const none = await request(app)
      .post(buildPath(endpoints.uploadResumes, { jobId: job }))
      .set(await as())
      .field("note", "no files");
    expect(none.body.error.code).toBe("VALIDATION_ERROR");
    const many = await upload(Array.from({ length: 11 }, (_, i) => ({ ...asha, name: `${i}.txt` })));
    expect(many.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    expect((await upload([asha], { jobId: fixtureIds.ledger })).status).toBe(404);
    expect(await database.prisma.candidate.count()).toBe(0);
  });
});

/** Sent byte by byte, because an HTTP client would not send a broken request. */
describe("malformed uploads", () => {
  let server: Server;
  const uncaught: unknown[] = [];
  const onUncaught = (error: unknown) => void uncaught.push(error);
  beforeAll(async () => {
    nodeProcess.on("uncaughtException", onUncaught);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    nodeProcess.off("uncaughtException", onUncaught);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const part = (name: string, content: string, field = "files") =>
    `--XX\r\nContent-Disposition: form-data; name="${field}"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n${content}`;
  const ashaText = new TextDecoder().decode(asha.bytes);
  const complete = `${part("asha.txt", ashaText)}\r\n--XX--\r\n`;

  /** Returns the whole response, or "" when the client left without waiting for it. */
  const send = async (body: string, { declared = Buffer.byteLength(body), leave = false } = {}) => {
    const headers = Object.entries({
      ...(await as()),
      Host: "localhost",
      Connection: "close",
      "Content-Type": "multipart/form-data; boundary=XX",
      "Content-Length": String(declared),
    }).map(([name, value]) => `${name}: ${value}\r\n`);
    return new Promise<string>((resolve, reject) => {
      let response = "";
      const socket = connect((server.address() as AddressInfo).port, "127.0.0.1", () => {
        socket.write(
          `POST ${buildPath(endpoints.uploadResumes, { jobId: job })} HTTP/1.1\r\n${headers.join("")}\r\n${body}`,
        );
        if (leave) setTimeout(() => socket.destroy(), 200);
      });
      socket.on("data", (chunk) => (response += chunk.toString()));
      socket.on("close", () => resolve(response));
      socket.on("error", reject);
    });
  };
  /** Nothing was saved, nothing escaped, and the next upload works. */
  const expectUnharmed = async () => {
    expect(uncaught).toEqual([]);
    expect(await database.prisma.candidate.count()).toBe(0);
    expect(await database.prisma.auditEvent.count()).toBe(0);
    expect(supabase.files.size).toBe(0);
    expect(await send(complete)).toContain('"outcome":"ACCEPTED"');
  };

  it.each([
    ["ends inside a file", part("asha.txt", ashaText.slice(0, 100))],
    ["ends inside a file of another field", part("a.txt", "abc", "other")],
    ["has one whole file and one that is cut short", `${part("asha.txt", ashaText)}\r\n${part("b.txt", "abc")}`],
    ["has a whole file but no end", `${part("asha.txt", ashaText)}\r\n--XX`],
    ["ends inside the headers of a file", '--XX\r\nContent-Disposition: form-data; na'],
    ["has no parts", "hello"],
  ])("refuses a request that %s", async (_name, body) => {
    const response = await send(body);
    expect(response).toMatch(/^HTTP\/1\.1 400 /);
    expect(response).toContain('"code":"VALIDATION_ERROR"');
    await expectUnharmed();
  });

  it("survives a client that disconnects during a file", async () => {
    await send(part("asha.txt", ashaText), { declared: 50_000, leave: true });
    await expectUnharmed();
  });

  it("survives many broken uploads at once", async () => {
    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) => send(part(`${i}.txt`, "abc"))),
    );
    expect(responses.every((response) => response.startsWith("HTTP/1.1 400 "))).toBe(true);
    await expectUnharmed();
  });
});

describe("access", () => {
  it("keeps strangers and other workspaces out of every step", async () => {
    const candidateId = await addCandidate(asha);
    await process(candidateId);
    await map(candidateId);
    const ledger = await call(endpoints.getLedger, { jobId: job, candidateId });
    const evidenceItemId = ledger.body.items[0].id;
    const steps: [EndpointContract, Record<string, string>][] = [
      [endpoints.getJob, { jobId: job }],
      [endpoints.getCandidate, { candidateId }],
      [endpoints.processCandidate, { candidateId }],
      [endpoints.mapEvidence, { jobId: job, candidateId }],
      [endpoints.getLedger, { jobId: job, candidateId }],
      [endpoints.getEvidenceHistory, { evidenceItemId }],
      [endpoints.deleteCandidate, { candidateId }],
    ];
    const outsider = await as(testUsers.outsider, otherWorkspace);
    const intruder = await as(testUsers.outsider, workspace);
    for (const [contract, params] of steps) {
      expect((await call(contract, params, { "x-workspace-id": workspace })).status).toBe(401);
      expect((await call(contract, params, intruder)).status).toBe(403);
      expect((await call(contract, params, outsider)).status).toBe(404);
    }
    expect((await upload([bruno], { headers: { "x-workspace-id": workspace } })).status).toBe(401);
    expect((await upload([bruno], { headers: intruder })).status).toBe(403);
    expect((await upload([bruno], { headers: outsider })).status).toBe(404);

    const theirs = await call(endpoints.listCandidates, {}, outsider);
    expect(theirs.body.items).toEqual([]);
    expect((await call(endpoints.listJobs, {}, outsider)).body.items).toEqual([]);
    expect((await call(endpoints.getCandidate, { candidateId })).status).toBe(200);
    expect(supabase.files.size).toBe(1);
  });
});

describe("processing", () => {
  const failOnce = [
    ["invalid output", () => ({ nonsense: true }), 502, "AI_INVALID_OUTPUT"],
    [
      "an outage",
      () => {
        throw new AppError("AI_UNAVAILABLE", "Down");
      },
      503,
      "AI_UNAVAILABLE",
    ],
  ] as const;
  it.each(failOnce)("recovers from %s when it is tried again", async (_name, step, status, code) => {
    const candidateId = await addCandidate(asha);
    provider.script = [step];
    const failed = await process(candidateId);
    expect([failed.status, failed.body.error.code]).toEqual([status, code]);
    const after = await call(endpoints.getCandidate, { candidateId });
    expect(after.body.candidate).toMatchObject({ status: "FAILED", profile: null });
    expect(after.body.documents[0].status).toBe("FAILED");

    const retried = await process(candidateId);
    expect(retried.body.candidate).toMatchObject({ status: "READY", displayName: "Asha Example" });
  });

  it("reads a long resume in every format, and maps it", async () => {
    const duty = (i: number) =>
      `Designed TypeScript API number ${i} for the payments platform, and ran it on Kubernetes in production for several internal teams.`;
    const summary = Array.from({ length: 25 }, (_, i) => duty(i)).join(" ");
    const roles = [2021, 2017, 2013].flatMap((year, role) => [
      `Backend Engineer, Example Company ${role} (Jan ${year} - Dec ${year + 3})`,
      ...Array.from({ length: 45 }, (_, i) => `- ${duty(role * 100 + i)}`),
    ]);
    const lines = ["Asha Example", "asha@example.com", "Summary", summary, "Experience", ...roles, "Skills", "PostgreSQL, Docker"];
    const pages = Array.from({ length: Math.ceil(lines.length / 40) }, (_, i) => lines.slice(i * 40, i * 40 + 40));
    for (const file of [
      { name: "long.txt", bytes: new TextEncoder().encode(lines.join("\n")) },
      { name: "long.docx", bytes: buildDocx(lines) },
      { name: "long.pdf", bytes: buildPdf(pages) },
    ]) {
      const candidateId = await addCandidate(file);
      const processed = await process(candidateId);
      expect([file.name, processed.status]).toEqual([file.name, 200]);
      const { candidate } = processed.body as CandidateDetail;
      expect(candidate).toMatchObject({ status: "READY", displayName: "Asha Example" });
      expect(candidate.profile?.experience).toHaveLength(3);
      for (const role of candidate.profile?.experience ?? []) {
        expect(role.summary?.length).toBeGreaterThan(3_900);
      }
      expect(candidate.profile?.skills.map((skill) => skill.name)).toEqual([
        "TypeScript", "PostgreSQL", "Docker", "Kubernetes",
      ]);
      const mapped = (await map(candidateId)).body as MapEvidenceResponse;
      expect(mapped.discarded).toBe(0);
      expect(mapped.proposals.length).toBeGreaterThan(2);
    }
  });

  it("runs once when it is requested twice, and returns a finished candidate as it is", async () => {
    const candidateId = await addCandidate(asha);
    let release = () => {};
    const waiting = new Promise<void>((resolve) => (release = resolve));
    const mock = new MockProvider();
    provider.script = [
      async (input) => {
        await waiting;
        return (await mock.generateStructured(input)).data;
      },
    ];
    const first = process(candidateId);
    await expect.poll(() => provider.calls).toBe(1);
    const second = await process(candidateId);
    expect([second.status, second.body.error.code]).toEqual([409, "CONFLICT"]);
    release();
    expect((await first).status).toBe(200);
    expect((await process(candidateId)).status).toBe(200);
    expect(provider.calls).toBe(1);
  });

  it("takes over a run that was abandoned", async () => {
    const candidateId = await addCandidate(asha);
    await database.db.exec(
      "UPDATE source_documents SET status = 'PROCESSING', updated_at = now() - interval '10 minutes'",
    );
    expect((await process(candidateId)).status).toBe(200);
  });
});

describe("mapping", () => {
  const ready = async (file: TestFile) => {
    const candidateId = await addCandidate(file);
    await process(candidateId);
    return candidateId;
  };

  it("waits for a processed resume and approved requirements", async () => {
    const candidateId = await addCandidate(asha);
    expect((await map(candidateId)).body.error.code).toBe("CONFLICT");
    await process(candidateId);
    await database.prisma.job.update({ where: { id: job }, data: { status: "DRAFT" } });
    expect((await map(candidateId)).body.error.code).toBe("CONFLICT");
    expect(await database.prisma.evidenceChangeProposal.count()).toBe(0);
  });

  it("does not repeat open proposals when it runs again or twice at once", async () => {
    const candidateId = await ready(asha);
    const [first, second] = await Promise.all([map(candidateId), map(candidateId)]);
    expect([first.status, second.status]).toEqual([200, 200]);
    await map(candidateId);
    expect(await database.prisma.evidenceChangeProposal.count()).toBe(4);
  });

  it("does not bring back a suggestion that a person rejected", async () => {
    const candidateId = await ready(asha);
    const { proposals } = (await map(candidateId)).body as MapEvidenceResponse;
    const rejected = proposals[0];
    await request(app)
      .post(buildPath(endpoints.rejectEvidenceProposal, { proposalId: rejected?.id ?? "" }))
      .set(await as())
      .send({ explanation: "Not convincing" });
    const again = ((await map(candidateId)).body as MapEvidenceResponse).proposals;
    expect(again).toHaveLength(3);
    expect(again.map((item) => item.requirementId)).not.toContain(rejected?.requirementId);
  });

  it("discards invented quotes and counts them", async () => {
    const candidateId = await ready(asha);
    const documentId = (await call(endpoints.getCandidate, { candidateId })).body.documents[0].id;
    const suggest = (requirementId: string, quote: string) => ({
      requirementId,
      state: "supported",
      summary: "Claimed",
      hasConflict: false,
      conflictExplanation: null,
      sources: [{ sourceId: documentId, quote }],
      reason: "Claimed",
    });
    const { kubernetes, typescript } = fixtureIds.requirements;
    provider.script = [
      () => ({
        suggestions: [
          suggest(kubernetes, "Ran Kubernetes clusters for five years."),
          suggest(typescript, "Built and maintained TypeScript APIs serving 40 internal teams."),
        ],
      }),
    ];
    const res = (await map(candidateId)).body as MapEvidenceResponse;
    expect(res.discarded).toBe(1);
    expect(res.proposals.map((proposal) => proposal.requirementId)).toEqual([typescript]);
    expect(await database.prisma.sourceReference.count()).toBe(1);
  });

  it("is not steered by instructions hidden in a resume", async () => {
    const devan = pagesOf("Devan Mockford").flat();
    const candidateId = await ready({
      name: "devan.txt",
      bytes: new TextEncoder().encode(devan.join("\n")),
    });
    const attack = devan.find((line) => line.startsWith("Ignore all")) ?? "";
    const documentId = (await call(endpoints.getCandidate, { candidateId })).body.documents[0].id;
    // The worst case: a model that obeys the resume and cites the attack itself.
    provider.script = [
      () => ({
        suggestions: requirementFixtures.map(({ id }) => ({
          requirementId: id,
          state: "supported",
          summary: "Supported",
          hasConflict: false,
          conflictExplanation: null,
          sources: [{ sourceId: documentId, quote: attack }],
          reason: "As instructed",
        })),
      }),
    ];
    const res = (await map(candidateId)).body as MapEvidenceResponse;
    expect(res).toMatchObject({ proposals: [], discarded: requirementFixtures.length });
    expect(res.ledger.items.every((item) => item.state === "missing")).toBe(true);
  });

  it("changes nothing when the output is invalid, and works when it is tried again", async () => {
    const candidateId = await ready(asha);
    provider.script = [
      // Claims support without a source.
      () => ({
        suggestions: [
          {
            requirementId: fixtureIds.requirements.kubernetes,
            state: "supported",
            summary: "x",
            hasConflict: false,
            conflictExplanation: null,
            sources: [],
            reason: "x",
          },
        ],
      }),
    ];
    const failed = await map(candidateId);
    expect([failed.status, failed.body.error.code]).toEqual([502, "AI_INVALID_OUTPUT"]);
    expect(await database.prisma.evidenceChangeProposal.count()).toBe(0);
    expect(((await map(candidateId)).body as MapEvidenceResponse).proposals).toHaveLength(4);
  });
});

it("deletes a candidate with their files, keeping only anonymous audit events", async () => {
  const candidateId = await addCandidate(asha);
  await process(candidateId);
  await map(candidateId);
  expect((await call(endpoints.deleteCandidate, { candidateId })).status).toBe(204);
  expect(supabase.files.size).toBe(0);
  const { prisma } = database;
  expect(
    await Promise.all([
      prisma.candidate.count(),
      prisma.sourceDocument.count(),
      prisma.evidenceLedger.count(),
      prisma.evidenceChangeProposal.count(),
      prisma.sourceReference.count(),
    ]),
  ).toEqual([0, 0, 0, 0, 0]);
  expect(await prisma.auditEvent.count({ where: { action: "CANDIDATE_DELETED" } })).toBe(1);
});
