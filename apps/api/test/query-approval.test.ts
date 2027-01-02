import {
  buildPath,
  endpoints,
  type CandidateQueryResponse,
  type JobAnalysisResponse,
  type JobStatus,
  type MapEvidenceResponse,
  type ResumeUploadResponse,
} from "@hireflow/shared";
import { fixtureIds } from "@hireflow/shared/fixtures";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testApp, testBackend } from "./helpers.js";
import { startTestDatabase, type TestDatabase } from "./support/database.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

/**
 * Only requirements that a recruiter approved may reach a question or an answer. Everything
 * goes through the real API and a real database: jobs are created and analyzed, and resumes
 * uploaded, processed, mapped and reviewed. Only the job's status is set in the database,
 * because no endpoint approves requirements yet.
 */
const { workspace, otherWorkspace } = fixtureIds;
let supabase: FakeSupabase;
let database: TestDatabase;
let app: ReturnType<typeof testApp>["app"];

beforeAll(async () => {
  [supabase, database] = await Promise.all([startFakeSupabase([]), startTestDatabase()]);
  ({ app } = testApp({ backend: testBackend(database.prisma, supabase.url) }));
}, 60_000);
beforeEach(async () => {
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
});
afterAll(async () => {
  await Promise.all([supabase?.stop(), database?.stop()]);
});

const ours = { user: testUsers.recruiter, workspaceId: workspace };
const theirs = { user: testUsers.outsider, workspaceId: otherWorkspace };
type Member = typeof ours;
const headers = async ({ user, workspaceId }: Member) => ({
  Authorization: `Bearer ${await supabase.signToken({ sub: user.id, email: user.email })}`,
  "x-workspace-id": workspaceId,
});
const post = async (path: string, status: number, body: object = {}, member = ours) => {
  const response = await request(app).post(path).set(await headers(member)).send(body);
  expect([response.status, response.body.error]).toEqual([status, undefined]);
  return response.body as unknown;
};
const ask = async (question: string, jobId: string | null, member = ours) => {
  const body = await post(buildPath(endpoints.queryCandidates), 200, { question, jobId }, member);
  return endpoints.queryCandidates.response.parse(body) as CandidateQueryResponse;
};

/** Creates and analyzes a job. It is a DRAFT with unapproved requirements after that. */
async function analyzedJob(skill: string, member = ours) {
  const description = `Requirements\n- ${skill}`;
  const { id } = (await post(buildPath(endpoints.createJob), 201, { title: `${skill} role`, description }, member)) as { id: string };
  const analysis = (await post(buildPath(endpoints.analyzeJob, { jobId: id }), 200, {}, member)) as JobAnalysisResponse;
  expect(analysis.job.status).toBe("DRAFT");
  expect(analysis.requirements.map(({ label }) => label)).toEqual([expect.stringContaining(skill)]);
  return id;
}
/** Adds a candidate whatever the job's status is, as when drafts still took resumes. */
async function candidate(jobId: string, text: string, member = ours) {
  const { status } = await database.prisma.job.findUniqueOrThrow({ where: { id: jobId } });
  await setStatus(jobId, "READY");
  const response = await request(app)
    .post(buildPath(endpoints.uploadResumes, { jobId }))
    .set(await headers(member))
    .attach("files", Buffer.from(text), "resume.txt");
  const [result] = (response.body as ResumeUploadResponse).results;
  if (result?.outcome !== "ACCEPTED") throw new Error(JSON.stringify(response.body));
  await setStatus(jobId, status);
  await post(buildPath(endpoints.processCandidate, { candidateId: result.candidate.id }), 200, {}, member);
  return result.candidate.id;
}
const setStatus = (id: string, status: JobStatus) =>
  database.prisma.job.update({ where: { id }, data: { status } });

// Neither word is on the list of common skills, so only a requirement can allow it.
const RESUME = "Asha Example\nExperience\nBuilt Zigbee firmware for lamps.\nUsed TypeScript daily.";
const ABOUT_DRAFT = "Who mentions Zigbee?";
const UNRESOLVED = "Which requirements have unresolved evidence?";
const NOT_APPROVED = /requirements have not been approved/;
const basesOf = ({ matches }: CandidateQueryResponse) =>
  matches.flatMap(({ findings }) => findings.map(({ basis }) => basis));

describe.each(["DRAFT", "ANALYZING", "FAILED", "ARCHIVED"] as const)("requirements of a job that is %s", (status) => {
  it("do not change what a question may ask, in the job or the workspace", async () => {
    const jobId = await analyzedJob("Zigbee firmware");
    await candidate(jobId, RESUME);
    await setStatus(jobId, status);
    for (const scope of [jobId, null]) {
      const body = await ask(ABOUT_DRAFT, scope);
      expect(body).toMatchObject({ outcome: "NOT_UNDERSTOOD", matches: [] });
      expect(body.answer).toContain("“Zigbee”");
    }
    // The same data is an answer once the requirements are approved, so nothing else stopped it.
    await setStatus(jobId, "READY");
    for (const scope of [jobId, null]) {
      const body = await ask(ABOUT_DRAFT, scope);
      expect(body.outcome).toBe("ANSWERED");
      expect(body.matches.map(({ displayName }) => displayName)).toEqual(["Asha Example"]);
    }
  });

  it("are never suggested as a question", async () => {
    const jobId = await analyzedJob("Zigbee firmware");
    await setStatus(jobId, status);
    for (const scope of [jobId, null]) {
      for (const question of ["Who is the best candidate?", ABOUT_DRAFT]) {
        const { suggestedQuestions } = await ask(question, scope);
        expect(suggestedQuestions.length).toBeGreaterThan(0);
        expect(suggestedQuestions.join(" ")).not.toMatch(/zigbee|firmware/i);
      }
    }
    await setStatus(jobId, "READY");
    const { suggestedQuestions } = await ask("Who is the best candidate?", jobId);
    expect(suggestedQuestions[0]).toMatch(/Zigbee firmware/);
  });

  it("do not appear in an answer, although the resume can still be searched", async () => {
    const jobId = await analyzedJob("TypeScript services");
    await candidate(jobId, RESUME);
    await setStatus(jobId, status);
    // The upload gave the ledger an entry for the draft requirement.
    expect(await database.prisma.evidenceItem.count()).toBe(1);

    for (const scope of [jobId, null]) {
      const unresolved = await ask(UNRESOLVED, scope);
      expect(unresolved).toMatchObject({ outcome: "NO_MATCHES", matches: [] });
      const topic = await ask("Who mentions TypeScript?", scope);
      expect(topic.outcome).toBe("ANSWERED");
      expect(basesOf(topic)).toEqual(["RESUME"]);
      expect(JSON.stringify([unresolved, topic])).not.toMatch(/TypeScript services|APPROVED_LEDGER/);
    }
    expect((await ask(UNRESOLVED, jobId)).limitations.join(" ")).toMatch(NOT_APPROVED);

    await setStatus(jobId, "READY");
    const unresolved = await ask(UNRESOLVED, jobId);
    expect(basesOf(unresolved)).toEqual(["APPROVED_LEDGER"]);
    expect(unresolved.limitations.join(" ")).not.toMatch(NOT_APPROVED);
  });
});

it("evidence and suggestions count only while their job is READY", async () => {
  const jobId = await analyzedJob("TypeScript");
  await setStatus(jobId, "READY");
  const map = async (candidateId: string) =>
    ((await post(buildPath(endpoints.mapEvidence, { jobId, candidateId }), 200)) as MapEvidenceResponse).proposals;
  for (const proposal of await map(await candidate(jobId, RESUME))) {
    await post(buildPath(endpoints.approveEvidenceProposal, { proposalId: proposal.id }), 200);
  }
  expect(await map(await candidate(jobId, RESUME.replace("Asha", "Bruno")))).toHaveLength(1);

  const question = "Who mentions TypeScript?";
  for (const scope of [jobId, null]) {
    const body = await ask(question, scope);
    expect(basesOf(body)).toContain("APPROVED_LEDGER");
    expect(body.limitations.join(" ")).toContain("1 suggestion is waiting for review");
  }
  await setStatus(jobId, "DRAFT");
  for (const scope of [jobId, null]) {
    const body = await ask(question, scope);
    expect(new Set(basesOf(body))).toEqual(new Set(["RESUME"]));
    expect(body.limitations.join(" ")).not.toContain("waiting for review");
  }
});

it("a draft next to a READY job adds nothing to a question about all jobs", async () => {
  const ready = await analyzedJob("TypeScript services");
  const draft = await analyzedJob("Zigbee firmware");
  await setStatus(ready, "READY");
  await candidate(ready, RESUME);
  await candidate(draft, RESUME);
  expect((await ask(ABOUT_DRAFT, null)).outcome).toBe("NOT_UNDERSTOOD");
  const unresolved = await ask(UNRESOLVED, null);
  const labels = unresolved.matches.flatMap(({ findings }) => findings.map(({ requirement }) => requirement?.jobId));
  expect(labels).toEqual([ready]);
});

it("another workspace's READY job changes nothing here", async () => {
  const jobId = await analyzedJob("TypeScript services");
  await setStatus(jobId, "READY");
  await candidate(jobId, RESUME);
  const foreign = await analyzedJob("Zigbee firmware", theirs);
  await setStatus(foreign, "READY");
  await candidate(foreign, RESUME.replace("Asha", "Farah"), theirs);

  for (const scope of [jobId, null]) {
    expect((await ask(ABOUT_DRAFT, scope)).outcome).toBe("NOT_UNDERSTOOD");
    const body = await ask("Who is the best candidate?", scope);
    expect(body.suggestedQuestions.join(" ")).not.toMatch(/zigbee/i);
    expect(JSON.stringify(await ask(UNRESOLVED, scope))).not.toMatch(/Farah|Zigbee/);
  }
  expect((await ask(ABOUT_DRAFT, null, theirs)).matches.map(({ displayName }) => displayName)).toEqual(["Farah Example"]);
  const hidden = await request(app)
    .post(buildPath(endpoints.queryCandidates))
    .set(await headers(ours))
    .send({ question: ABOUT_DRAFT, jobId: foreign });
  expect(hidden.status).toBe(404);
});
