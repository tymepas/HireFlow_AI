import { randomUUID } from "node:crypto";
import {
  buildPath,
  endpoints,
  type CandidateQueryResponse,
  type EvidenceState,
} from "@hireflow/shared";
import { jobFixture } from "@hireflow/shared/fixtures";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPassage } from "../src/documents/locate.js";
import { testApp, testBackend } from "./helpers.js";
import { startTestDatabase, type TestDatabase } from "./support/database.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

/**
 * Questions about pools that would take long to build through uploads. Every test
 * has its own workspace, and writes its candidates straight to the database.
 */
let supabase: FakeSupabase;
let database: TestDatabase;
let app: ReturnType<typeof testApp>["app"];

beforeAll(async () => {
  [supabase, database] = await Promise.all([startFakeSupabase([]), startTestDatabase()]);
  ({ app } = testApp({ backend: testBackend(database.prisma, supabase.url) }));
  // Evidence is written here without its proposals. The real rule is tested in review.test.ts.
  await database.db.exec("ALTER TABLE evidence_items DISABLE TRIGGER evidence_items_require_approval");
}, 60_000);
afterAll(async () => {
  await Promise.all([supabase?.stop(), database?.stop()]);
});

interface Entry {
  label: string;
  state: EvidenceState;
  summary?: string;
  passages?: string[];
  conflict?: string;
}
interface Person {
  name: string;
  resume?: string;
  status?: "READY" | "PROCESSING" | "FAILED";
  evidence?: Entry[];
}

/** Creates a workspace with one job, and returns a way to ask about it. */
async function pool(people: Person[], labels = ["TypeScript APIs", "Kubernetes operations"]) {
  const { prisma } = database;
  const workspaceId = randomUUID();
  const jobId = randomUUID();
  await prisma.workspace.create({ data: { id: workspaceId, name: "Test", slug: workspaceId } });
  await prisma.workspaceMember.create({ data: { workspaceId, userId: testUsers.recruiter.id } });
  await prisma.job.create({ data: { ...jobFixture, id: jobId, workspaceId } });
  const requirements = labels.map((label, position) => ({
    category: "SKILL" as const,
    importance: "REQUIRED" as const,
    sourceExcerpt: label,
    id: randomUUID(),
    workspaceId,
    jobId,
    position,
    label,
    description: label,
  }));
  await prisma.jobRequirement.createMany({ data: requirements });

  const rows = people.map((person) => ({ ...person, id: randomUUID(), documentId: randomUUID(), ledgerId: randomUUID() }));
  await prisma.candidate.createMany({
    data: rows.map(({ id, name, status = "READY" }) => ({ id, workspaceId, displayName: name, status })),
  });
  await prisma.sourceDocument.createMany({
    data: rows.map(({ id, documentId, resume = "", status = "READY" }) => ({
      id: documentId, workspaceId, candidateId: id, kind: "RESUME" as const, fileName: "cv.txt", mimeType: "text/plain",
      sizeBytes: 1, sha256: documentId, storagePath: documentId, extractedText: resume, status,
    })),
  });
  await prisma.evidenceLedger.createMany({
    data: rows.map(({ id, ledgerId }) => ({ id: ledgerId, workspaceId, jobId, candidateId: id })),
  });
  for (const { id, documentId, ledgerId, evidence = [] } of rows) {
    for (const { label, state, summary = "A summary", passages = [], conflict } of evidence) {
      const requirementId = requirements.find((item) => item.label === label)?.id ?? "";
      const references = passages.map((passage) => ({
        id: randomUUID(), workspaceId, candidateId: id, requirementId, sourceType: "resume" as const, sourceDocumentId: documentId, passage,
      }));
      await prisma.sourceReference.createMany({ data: references });
      await prisma.evidenceItem.create({
        data: {
          workspaceId, ledgerId, candidateId: id, requirementId, state, summary,
          hasConflict: conflict !== undefined, conflictExplanation: conflict ?? null,
          sourceReferenceIds: references.map((reference) => reference.id),
        },
      });
    }
  }

  const headers = {
    Authorization: `Bearer ${await supabase.signToken({ sub: testUsers.recruiter.id, email: testUsers.recruiter.email })}`,
    "x-workspace-id": workspaceId,
  };
  return async (question: string): Promise<CandidateQueryResponse> => {
    const response = await request(app).post(buildPath(endpoints.queryCandidates)).set(headers).send({ question, jobId });
    expect(response.status).toBe(200);
    expect(endpoints.queryCandidates.response.safeParse(response.body).success).toBe(true);
    return response.body as CandidateQueryResponse;
  };
}
const names = (body: CandidateQueryResponse) => body.matches.map((match) => match.displayName);
const passagesOf = (body: CandidateQueryResponse) =>
  body.matches.flatMap((match) => match.findings.flatMap((finding) => finding.sources.map((source) => source.passage)));

describe("evidence status questions (H1)", () => {
  const people: Person[] = [
    { name: "Supported", evidence: [{ label: "TypeScript APIs", state: "supported", passages: ["Built TypeScript APIs."] }] },
    { name: "Partial", evidence: [{ label: "TypeScript APIs", state: "partial", passages: ["TypeScript"] }] },
    { name: "Missing", evidence: [{ label: "TypeScript APIs", state: "missing" }] },
  ];

  it.each([
    "Which candidates have no approved evidence for TypeScript?",
    "Which candidates have no evidence for TypeScript?",
    "Who is without approved evidence for TypeScript?",
    "Which candidates do not have approved evidence for TypeScript?",
    "Which candidates are missing approved evidence for TypeScript?",
  ])("%s", async (question) => {
    const body = await (await pool(people))(question);
    expect(names(body)).toEqual(["Missing"]);
    expect(body.limitations.join(" ")).toContain("does not mean the candidate lacks the ability");
  });

  it("finds supported evidence only when that is the question", async () => {
    const ask = await pool(people);
    expect(names(await ask("Which candidates have supported evidence for TypeScript?"))).toEqual(["Supported"]);
    for (const question of ["Who has evidence for TypeScript that is not approved?", "Who has no evidence gaps?", "Who has no missing evidence?"]) {
      expect(await ask(question)).toMatchObject({ outcome: "NOT_UNDERSTOOD", matches: [] });
    }
  });
});

describe("dates and contact details (H2)", () => {
  it.each([
    "Python Developer, Acme 2019-2023",
    "Python Developer, Acme 2019 - 2023",
    "Python Developer, Acme 2019\u20132023",
    "Python Developer, Acme 01/2019 - 03/2023",
    "Python Developer, Acme (2019-01 to 2023-04)",
    "Python Developer, Acme 15.01.2019 - 30.04.2023",
    "Python Developer, Acme, Jan 2019 - Mar 2023",
  ])("keeps the whole line: %s", async (line) => {
    const body = await (await pool([{ name: "Asha", resume: `Experience\n${line}` }]))("Who mentions Python?");
    expect(passagesOf(body)).toEqual([line]);
  });

  it.each([
    ["Python Developer | asha@example.com | Pune", "Python Developer"],
    ["Python Developer, +91 98765 43210", "Python Developer"],
    ["Python Developer 9876543210", "Python Developer"],
    ["Python Developer (020) 7946-0958", "Python Developer"],
    ["Phone: 2019 2023, Python Developer", "Python Developer"],
    ["Python Developer, 020 1998 2004", "Python Developer"],
  ])("leaves the contact details out: %s", async (line, kept) => {
    const resume = `Asha Example\n${line}`;
    const body = await (await pool([{ name: "Asha", resume }]))("Who mentions Python?");
    expect(passagesOf(body)).toEqual([kept]);
    // Still the resume's own words.
    expect(findPassage(resume, kept)?.passage).toBe(kept);
  });

  it("leaves them out of approved evidence too", async () => {
    const line = "TypeScript lead, asha@example.com, +91 98765 43210";
    const ask = await pool([
      { name: "Asha", resume: line, evidence: [{ label: "TypeScript APIs", state: "supported", passages: [line], summary: "Call 98765 43210 about TypeScript" }] },
    ]);
    for (const question of ["Who mentions TypeScript?", "Who has supported evidence?"]) {
      const body = await ask(question);
      expect(names(body)).toEqual(["Asha"]);
      expect(JSON.stringify(body)).not.toMatch(/example\.com|98765|43210/);
    }
  });
});

describe("evidence next to contact details", () => {
  const entry = (passage: string, more: Partial<Entry> = {}): Entry => ({
    label: "TypeScript APIs", state: "supported", passages: [passage], ...more,
  });

  it("cites the part with the evidence, not the longest part", async () => {
    const line = "TypeScript APIs, asha@example.com, enjoys long walks, chess, pottery and photography at weekends";
    const ask = await pool([{ name: "Asha", resume: line, evidence: [entry(line)] }]);
    for (const question of ["Who mentions TypeScript?", "Who has supported evidence for TypeScript?"]) {
      const body = await ask(question);
      expect(passagesOf(body), question).toEqual(["TypeScript APIs"]);
      expect(findPassage(line, "TypeScript APIs")?.passage).toBe("TypeScript APIs");
    }
  });

  it("cites every part that has some of the evidence", async () => {
    const line = "Built APIs | 98765_43210 | in TypeScript | asha@example.com | likes chess";
    const ask = await pool([{ name: "Asha", evidence: [entry(line)] }]);
    expect(passagesOf(await ask("Who has supported evidence?"))).toEqual(["Built APIs", "in TypeScript"]);
  });

  it("keeps evidence in other words than the requirement", async () => {
    const line = "Coached four juniors, asha@example.com";
    const ask = await pool(
      [{ name: "Asha", evidence: [entry(line, { label: "Mentoring or leadership" })] }],
      ["Mentoring or leadership"],
    );
    expect(passagesOf(await ask("Who has supported evidence?"))).toEqual(["Coached four juniors"]);
  });

  it("does not cite a part that says the opposite once it is alone", async () => {
    const line = "No experience with asha@example.com TypeScript";
    const ask = await pool([
      { name: "Approved", evidence: [entry(line)] },
      { name: "Resume", resume: line },
      { name: "Fine", evidence: [entry("Built TypeScript APIs.")] },
    ]);
    const status = await ask("Who has supported evidence for TypeScript?");
    expect(names(status)).toEqual(["Fine"]);
    expect(status.limitations.join(" ")).toContain("1 candidate has evidence that is not shown, because it cannot be cited without contact details.");
    expect(names(await ask("Who mentions TypeScript?"))).toEqual(["Fine"]);
  });

  it("does not claim support when the only evidence is an address", async () => {
    const ask = await pool([{ name: "Asha", evidence: [entry("typescript@example.com")] }]);
    const body = await ask("Who has supported evidence for TypeScript?");
    expect(body).toMatchObject({ outcome: "NO_MATCHES", matches: [] });
    // It does not say that there is none.
    expect(body.answer).toContain("No ledger entry about TypeScript that can be shown");
    expect(names(await ask("Who mentions TypeScript?"))).toEqual([]);
  });

  it("shows an unclear entry as a status when its source cannot be cited", async () => {
    const ask = await pool([{ name: "Asha", evidence: [entry("typescript@example.com", { state: "unclear" })] }]);
    const body = await ask("Who has unclear evidence for TypeScript?");
    expect(body.matches[0]?.findings[0]).toMatchObject({ state: "unclear", sources: [] });
    expect(body.limitations.join(" ")).toContain("without a source passage is only a status");
  });

  it("leaves contact details out of everything in an answer", async () => {
    const contacts = [
      "asha [at] example [dot] com", "98765_43210", "98765\u221243210", "\uff19\uff18\uff17\uff16\uff15\uff14\uff13\uff12\uff11\uff10", "linkedin.com/in/asha-example",
    ];
    for (const contact of contacts) {
      const line = `TypeScript APIs, ${contact}`;
      const ask = await pool([
        { name: "Asha", resume: `Summary\n${line}\nKafka | ${contact}`, evidence: [entry(line, { state: "unclear", summary: `Call ${contact}`, passages: [line, `TypeScript, ${contact}`], conflict: `Ask ${contact}` })] },
        // An unread resume is shown with its file name.
        { name: `cv ${contact}`, status: "PROCESSING" },
      ]);
      for (const question of ["Who mentions TypeScript?", "Who mentions Kafka?", "Who has unclear evidence?", "Which evidence items have conflicts?", "Which resumes have not been processed?"]) {
        const body = await ask(question);
        expect(body.outcome, question).toBe("ANSWERED");
        expect(JSON.stringify(body), `${question} ${contact}`).not.toContain(contact);
      }
    }
  });
});

it("only suggests questions that it can answer", async () => {
  const ask = await pool([{ name: "Asha" }], ["Docker, Kubernetes", "Python/Java", "Female leaders", "TypeScript & React", "Kafka"]);
  const { suggestedQuestions } = await ask("Who is the best candidate?");
  expect(suggestedQuestions.slice(0, 2)).toEqual([
    "Which candidates mention TypeScript and React?",
    "Which candidates mention Kafka?",
  ]);
  for (const question of suggestedQuestions) {
    expect(["ANSWERED", "NO_MATCHES"], question).toContain((await ask(question)).outcome);
  }
});

describe("a status and another claim in one question (H1)", () => {
  it("does not apply the status to both topics", async () => {
    const ask = await pool([
      { name: "Asha", resume: "Ran Kubernetes.", evidence: [{ label: "TypeScript APIs", state: "missing" }, { label: "Kubernetes operations", state: "supported", passages: ["Ran Kubernetes."] }] },
      { name: "Bruno", evidence: [{ label: "TypeScript APIs", state: "missing" }, { label: "Kubernetes operations", state: "missing" }] },
    ]);
    const mixed = await ask("Who mentions Kubernetes and has no approved evidence for TypeScript?");
    // Before, this returned Bruno, who does not mention Kubernetes, and left Asha out.
    expect(mixed).toMatchObject({ outcome: "NOT_UNDERSTOOD", matches: [] });
    expect(names(await ask("Who has no approved evidence for TypeScript?"))).toEqual(["Asha", "Bruno"]);
  });
});

describe("long and repetitive resumes (H3)", () => {
  /** The longest time in which the API could not do anything else. */
  async function longestPause(work: () => Promise<unknown>) {
    let longest = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 5);
    await work();
    clearInterval(timer);
    return longest;
  }

  it("does not block the API", async () => {
    const same = "- Built TypeScript services.\n".repeat(2_000);
    const different = Array.from({ length: 1_000 }, (_, i) => `- Built TypeScript service number ${i} for payments.`).join("\n");
    const ask = await pool([
      ...Array.from({ length: 5 }, (_, i) => ({ name: `Same ${i}`, resume: `Experience\n${same}` })),
      ...Array.from({ length: 5 }, (_, i) => ({ name: `Different ${i}`, resume: `Experience\n${different}` })),
    ]);
    const startedAt = performance.now();
    let body: CandidateQueryResponse | undefined;
    const pause = await longestPause(async () => (body = await ask("Who mentions TypeScript or Docker or Kafka?")));
    expect(body?.matches).toHaveLength(10);
    for (const match of body?.matches ?? []) {
      const passages = match.findings.flatMap((finding) => finding.sources.map((source) => source.passage));
      expect(passages).toHaveLength(match.displayName.startsWith("Same") ? 1 : 3);
    }
    expect(performance.now() - startedAt).toBeLessThan(5_000);
    expect(pause).toBeLessThan(400);
  }, 60_000);
});

describe("combined questions (M1)", () => {
  const supported = (label: string, passage: string): Entry => ({ label, state: "supported", passages: [passage] });
  const people: Person[] = [
    { name: "Both", evidence: [supported("TypeScript APIs", "Built TypeScript APIs."), supported("Kubernetes operations", "Ran Kubernetes.")] },
    { name: "One", evidence: [supported("TypeScript APIs", "Built TypeScript APIs."), { label: "Kubernetes operations", state: "missing" }] },
    { name: "Two", evidence: [{ label: "TypeScript APIs", state: "missing" }, supported("Kubernetes operations", "Ran Kubernetes.")] },
  ];

  it.each([
    ["Which candidates have approved evidence for TypeScript and Kubernetes?", ["Both"]],
    ["Which candidates have approved evidence for both TypeScript and Kubernetes?", ["Both"]],
    ["Which candidates have approved evidence for TypeScript or Kubernetes?", ["Both", "One", "Two"]],
    ["Which candidates have missing or unclear evidence for TypeScript or Kubernetes?", ["One", "Two"]],
  ])("%s", async (question, expected) => {
    const body = await (await pool(people))(question);
    expect(names(body)).toEqual(expected);
  });

  it("refuses what it cannot combine reliably", async () => {
    const ask = await pool(people);
    for (const question of [
      "Who has supported TypeScript and missing Kubernetes evidence?",
      "Who mentions TypeScript and React or Kubernetes?",
      "Who mentions TypeScript but not Kubernetes?",
      "Who mentions TypeScript? Who mentions Kubernetes?",
    ]) {
      expect(await ask(question), question).toMatchObject({ outcome: "NOT_UNDERSTOOD", matches: [] });
    }
  });
});

describe("sources (M3)", () => {
  it("does not match a topic on an approved entry without a source", async () => {
    const ask = await pool([
      { name: "Nothing cited", evidence: [{ label: "TypeScript APIs", state: "unclear", summary: "Not clear from the resume" }] },
      { name: "Cited", evidence: [{ label: "TypeScript APIs", state: "unclear", passages: ["Helped with TypeScript."] }] },
    ]);
    const topic = await ask("Who mentions TypeScript?");
    expect(names(topic)).toEqual(["Cited"]);
    expect(topic.limitations.join(" ")).toContain("does not show that the candidate has the ability");

    // Its status is still a status, and says that it is nothing more.
    const status = await ask("Which candidates have unclear evidence for TypeScript?");
    expect(names(status)).toEqual(["Cited", "Nothing cited"]);
    expect(status.limitations.join(" ")).toContain("without a source passage");
  });
});

describe("large pools (M4)", () => {
  const people = (count: number, change: (i: number) => Partial<Person> = () => ({})): Person[] =>
    Array.from({ length: count }, (_, i) => ({ name: `Person ${String(i).padStart(3, "0")}`, resume: "Skills\nPython", ...change(i) }));

  it("counts unread resumes that are not among the first 200 candidates", async () => {
    const ask = await pool(people(260, (i) => (i >= 200 ? { status: i % 2 === 0 ? "FAILED" : "PROCESSING" } : {})));
    const unread = await ask("Which resumes have not been processed?");
    expect(unread).toMatchObject({ outcome: "ANSWERED", answer: "60 candidates have a resume that has not been read." });
    expect(unread.matches).toHaveLength(50);
    expect(unread.limitations).toContain("Only the first 50 of 60 by name are shown.");

    const topic = await ask("Who mentions Python?");
    expect(topic.answer).toBe("Only the first 200 of 260 candidates by name were searched. 200 candidates match Python.");
    expect(topic.limitations.join(" ")).toContain("60 resumes could not be searched");
    const nothing = await ask("Who mentions Rust?");
    expect(nothing.answer).toMatch(/^Only the first 200 of 260 candidates by name were searched\./);
  }, 60_000);

  it("says that every resume was read only when that is true", async () => {
    expect((await (await pool(people(210)))("Which resumes have not been processed?")).answer).toBe("Every resume here has been read.");
    const one = await (await pool(people(205, (i) => (i === 204 ? { status: "FAILED" } : {}))))("Which resumes have not been processed?");
    expect(names(one)).toEqual(["Person 204"]);
  }, 60_000);
});

describe("what the resume really says (M6)", () => {
  it("does not match a candidate who says that they have not used it", async () => {
    const ask = await pool([
      { name: "Denies", resume: "Skills\nPython. No Kubernetes experience." },
      { name: "Denies, approved", evidence: [{ label: "Kubernetes operations", state: "unclear", passages: ["No Kubernetes experience."] }] },
      { name: "Learning", resume: "Summary\nCurrently learning Kubernetes." },
      { name: "Uses", resume: "Experience\nRan Kubernetes in production." },
    ]);
    const body = await ask("Who mentions Kubernetes?");
    expect(names(body)).toEqual(["Learning", "Uses"]);
    const textFor = (name: string) => body.matches.find((match) => match.displayName === name)?.findings[0]?.text;
    expect(textFor("Uses")).toBe("The resume mentions Kubernetes.");
    expect(textFor("Learning")).toContain("only as something the candidate is learning or has limited experience with");
    expect(body.limitations.join(" ")).toContain("2 candidates are not shown, because their documents mention this only to say that they have not done it.");
  });

  it("understands zeros, N/A and lists of missing skills", async () => {
    const ask = await pool([
      { name: "Zero", resume: "Skills\nKubernetes: 0 years" },
      { name: "Not applicable", resume: "Skills\nKubernetes: N/A" },
      { name: "List", resume: "Skills\nSkills I do not have:\n- Kubernetes\n- Terraform" },
      { name: "Ten years", resume: "Skills\nKubernetes: 10 years" },
      // The same line twice, with opposite meanings.
      { name: "Both", resume: "Summary\nI have not used:\nKubernetes\nSkills\nKubernetes" },
    ]);
    const body = await ask("Who mentions Kubernetes?");
    expect(names(body)).toEqual(["Both", "Ten years"]);
    expect(body.limitations.join(" ")).toContain("3 candidates are not shown");
  });

  it("does not take ordinary words for tools", async () => {
    const ask = await pool([
      { name: "Word", resume: "Summary\nI excel at teamwork and go the extra mile.\nStarted in Spring 2021." },
      { name: "Tool", resume: "Skills\nExcel, Go, Spring Boot" },
    ]);
    for (const tool of ["Excel", "Go", "Spring"]) expect(names(await ask(`Who mentions ${tool}?`)), tool).toEqual(["Tool"]);
  });

  it("does not claim that nobody mentions what somebody denies", async () => {
    const body = await (await pool([{ name: "Denies", resume: "No Kubernetes experience." }]))("Who mentions Kubernetes?");
    expect(body).toMatchObject({ outcome: "NO_MATCHES", matches: [] });
    expect(body.answer).toBe("Nothing in the resumes that were read, or in approved evidence, documents experience with Kubernetes.");
  });
});

describe("protected characteristics in a job's requirements (H4)", () => {
  const labels = [
    "Indian GST filing", "Delhi office support", "Young and energetic, not for the faint-hearted", "Female candidates preferred",
    "Native Hindi speaker", "Christian values", "Married applicants only", "No disability", "TypeScript APIs",
  ];
  const resume = "Summary\nIndian woman from Delhi, aged 28, Christian, married, no disability. Native Hindi speaker.\nIndian GST filing and TypeScript.";

  it("never finds people by who they are", async () => {
    const ask = await pool([{ name: "Asha", resume }], labels);
    for (const question of [
      "Which candidates are Indian?", "Show Indian candidates", "Who mentions Indian?", "Who is from Delhi?", "Show Delhi candidates",
      "Which candidates are young?", "Who mentions female?", "Which candidates are native Hindi speakers?", "Who is Christian?",
      "Who mentions Christian values?", "Who mentions married?", "Who mentions disability?", "Show Indian candidates with Indian GST filing",
    ]) {
      const body = await ask(question);
      expect(["DECLINED", "NOT_UNDERSTOOD"], question).toContain(body.outcome);
      expect(body.matches, question).toEqual([]);
      // Nor does it offer such a question instead.
      expect(body.suggestedQuestions.join(" ")).not.toMatch(/female|christian|married|disability|young|native/i);
    }
  });

  it("still finds the work itself", async () => {
    const ask = await pool([{ name: "Asha", resume }], labels);
    for (const question of ["Who mentions Indian GST filing?", "Who mentions GST filing?", "Which candidates mention TypeScript?"]) {
      expect(names(await ask(question)), question).toEqual(["Asha"]);
    }
  });
});
