import type * as ChildProcesses from "node:child_process";
import type { ChildProcess, ForkOptions } from "node:child_process";
import { getEventListeners } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { buildPath, endpoints, type ResumeUploadResponse } from "@hireflow/shared";
import { fixtureIds, jobFixture, requirementFixtures } from "@hireflow/shared/fixtures";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { READER_LIMITS, readIsolated } from "../src/documents/isolated.js";
import { testApp, testBackend } from "./helpers.js";
import { startTestDatabase, type TestDatabase } from "./support/database.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

/** Every reader that was started, and how many others were still running then. */
const readers = vi.hoisted(() => [] as { child: ChildProcess; othersAlive: number }[]);

/** Asks the operating system, so that it does not depend on the code under test. */
const isAlive = vi.hoisted(() => ({ pid }: ChildProcess) => {
  if (pid === undefined) return false;
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
});

vi.mock("node:child_process", async (original) => {
  const actual = await original<typeof ChildProcesses>();
  const worker = fileURLToPath(new URL("./support/controlled-worker.ts", import.meta.url));
  return {
    ...actual,
    fork: (_path: string, args: string[], options: ForkOptions) => {
      const othersAlive = readers.filter(({ child }) => isAlive(child)).length;
      const child = actual.fork(worker, args, options);
      readers.push({ child, othersAlive });
      return child;
    },
  };
});

const alive = () => readers.filter(({ child }) => isAlive(child)).length;
const pdf = (text: string) => new TextEncoder().encode(`%PDF-${text}`);
const read = (text: string, signal?: AbortSignal, timeoutMs = READER_LIMITS.timeoutMs) =>
  readIsolated("PDF", pdf(text), { limits: { ...READER_LIMITS, timeoutMs }, signal });
const started = (count: number) => expect.poll(() => readers.length, { timeout: 5_000 }).toBe(count);
/** The reader has the document and is busy with it. */
const busy = async (count: number) => {
  await started(count);
  await new Promise((resolve) => setTimeout(resolve, 300));
};

beforeEach(() => {
  readers.length = 0;
});
afterEach(() => {
  // Whatever a test did: never two at once, and nothing left running.
  expect(readers.map(({ othersAlive }) => othersAlive)).toEqual(readers.map(() => 0));
  expect(alive()).toBe(0);
});

describe("cancelling the reader", () => {
  const reason = new Error("Cancelled");

  it("ends the running process before it gives the turn away", async () => {
    const controller = new AbortController();
    const held = read("HOLD", controller.signal);
    const next = read("next");
    await busy(1);
    expect(alive()).toBe(1);
    controller.abort(reason);
    await expect(held).rejects.toBe(reason);
    expect(isAlive(readers[0]?.child as ChildProcess)).toBe(false);
    expect(await next).toEqual({ kind: "TEXT", text: "next" });
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("takes a waiting document out of the queue without starting it", async () => {
    const [holder, waiting] = [new AbortController(), new AbortController()];
    const held = read("HOLD", holder.signal);
    const first = read("first");
    const cancelled = read("cancelled", waiting.signal);
    const last = read("last");
    await started(1);
    waiting.abort(reason);
    // At once, although the first document is still being read.
    await expect(cancelled).rejects.toBe(reason);
    expect(alive()).toBe(1);
    holder.abort(reason);
    await expect(held).rejects.toBe(reason);
    expect([await first, await last]).toMatchObject([{ text: "first" }, { text: "last" }]);
    expect(readers).toHaveLength(3);
    expect(getEventListeners(waiting.signal, "abort")).toHaveLength(0);
  });

  it("frees every place in the queue", async () => {
    const holder = new AbortController();
    const held = read("HOLD", holder.signal);
    for (let round = 0; round < 3; round += 1) {
      const controller = new AbortController();
      const waiting = Array.from({ length: 8 }, () => read("waiting", controller.signal));
      expect(await read("one too many")).toMatchObject({ kind: "UNAVAILABLE" });
      controller.abort(reason);
      for (const item of await Promise.allSettled(waiting)) expect(item).toEqual({ status: "rejected", reason });
    }
    holder.abort(reason);
    await expect(held).rejects.toBe(reason);
    expect(await read("next")).toMatchObject({ text: "next" });
    expect(readers).toHaveLength(2);
  });

  it("starts nothing when it is cancelled already, or before its turn has begun", async () => {
    await expect(read("never", AbortSignal.abort(reason))).rejects.toBe(reason);
    expect(readers).toHaveLength(0);
    const controller = new AbortController();
    const first = read("first");
    const second = read("second", controller.signal);
    // In the same moment in which the first one finishes.
    void first.then(() => controller.abort(reason));
    await Promise.allSettled([first, second]);
    expect(await read("next")).toMatchObject({ text: "next" });
  });

  it("settles once when a cancellation meets a timeout, an exit or an answer", async () => {
    for (const text of ["HOLD", "EXIT", "SLOW", "quick"]) {
      for (const delay of [0, 60, 100, 140, 400]) {
        const controller = new AbortController();
        const timeoutMs = text === "HOLD" ? 50 : 1_000;
        let settled = 0;
        const reading = read(text, controller.signal, timeoutMs).then(
          (result) => result.kind,
          (error: unknown) => (error === reason ? "CANCELLED" : error),
        );
        void reading.then(() => (settled += 1));
        setTimeout(() => controller.abort(reason), delay);
        const outcome = await reading;
        expect(["CANCELLED", text === "HOLD" || text === "EXIT" ? "REFUSED" : "TEXT"]).toContain(outcome);
        controller.abort(reason);
        expect([settled, alive()]).toEqual([1, 0]);
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      }
    }
    // The turn was given back every time.
    expect(await read("next")).toMatchObject({ text: "next" });
  }, 30_000);
});

describe("a client that disconnects during an upload", () => {
  let supabase: FakeSupabase;
  let database: TestDatabase;
  let server: Server;
  let logs: string[];
  const { workspace, job } = fixtureIds;

  beforeAll(async () => {
    [supabase, database] = await Promise.all([startFakeSupabase([]), startTestDatabase()]);
    const test = testApp({ backend: testBackend(database.prisma, supabase.url) });
    logs = test.logs;
    server = createServer(test.app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  }, 60_000);
  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
    await Promise.all([supabase?.stop(), database?.stop()]);
  });
  beforeEach(async () => {
    supabase.files.clear();
    supabase.state.afterStore = undefined;
    logs.length = 0;
    await database.db.exec("TRUNCATE workspaces CASCADE");
    await database.prisma.workspace.create({ data: { id: workspace, name: "Demo", slug: "demo" } });
    await database.prisma.workspaceMember.create({
      data: { workspaceId: workspace, userId: testUsers.recruiter.id },
    });
    await database.prisma.job.create({ data: jobFixture });
    await database.prisma.jobRequirement.createMany({ data: requirementFixtures });
  });

  const upload = async (texts: string[], signal?: AbortSignal) => {
    const body = new FormData();
    texts.forEach((text, index) => body.append("files", new Blob([pdf(text)]), `${index}.pdf`));
    const { id, email } = testUsers.recruiter;
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}${buildPath(endpoints.uploadResumes, { jobId: job })}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${await supabase.signToken({ sub: id, email })}`,
          "x-workspace-id": workspace,
        },
        body,
        ...(signal ? { signal } : {}),
      },
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as ResumeUploadResponse).results.map((result) =>
      result.outcome === "REJECTED" ? result.reason : result.outcome,
    );
  };
  const saved = async () => ({
    files: supabase.files.size,
    candidates: await database.prisma.candidate.count(),
    documents: await database.prisma.sourceDocument.count(),
    ledgers: await database.prisma.evidenceLedger.count(),
    created: await database.prisma.auditEvent.count({ where: { action: "CANDIDATE_CREATED" } }),
  });
  const everything = (count: number) => ({
    files: count, candidates: count, documents: count, ledgers: count, created: count,
  });
  /** Somebody else's upload, soon after. It would wait ten seconds behind a held reader. */
  const expectOthersToWork = async (text: string) => {
    const startedAt = performance.now();
    expect(await upload([text])).toEqual(["ACCEPTED"]);
    expect(performance.now() - startedAt).toBeLessThan(3_000);
  };

  it("stops the reader, skips the other files and saves nothing", async () => {
    const controller = new AbortController();
    const abandoned = upload(["HOLD 1", "HOLD 2", "never read"], controller.signal);
    await busy(1);
    controller.abort();
    await expect(abandoned).rejects.toThrow();
    await expect.poll(alive, { timeout: 2_000 }).toBe(0);
    await expectOthersToWork("Somebody else");
    // One for the file that was given up, and one for the other person.
    expect(readers).toHaveLength(2);
    expect(await saved()).toEqual(everything(1));
    // Nothing went wrong, so nothing is reported as an error.
    expect(logs.join("")).not.toMatch(/"level":(?:50|"error")|request failed/);
  });

  it("gives up its place in the queue", async () => {
    const [first, second] = [new AbortController(), new AbortController()];
    const holding = upload(["HOLD"], first.signal);
    await busy(1);
    const waiting = upload(["never read"], second.signal);
    // Long enough to reach the queue.
    await new Promise((resolve) => setTimeout(resolve, 300));
    second.abort();
    await expect(waiting).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 100));
    first.abort();
    await expect(holding).rejects.toThrow();
    await expectOthersToWork("Somebody else");
    expect(readers).toHaveLength(2);
    expect(await saved()).toEqual(everything(1));
  });

  it("keeps the files that were already saved", async () => {
    const controller = new AbortController();
    const abandoned = upload(["First person", "HOLD", "never read"], controller.signal);
    await busy(2);
    controller.abort();
    await expect(abandoned).rejects.toThrow();
    await expect.poll(alive, { timeout: 2_000 }).toBe(0);
    expect(await saved()).toEqual(everything(1));
    // Trying again is safe.
    expect(await upload(["First person", "Second person"])).toEqual(["DUPLICATE", "ACCEPTED"]);
    expect(await saved()).toEqual(everything(2));
  });

  it("removes a file that was stored but not saved yet", async () => {
    const controller = new AbortController();
    let wasStored = 0;
    supabase.state.afterStore = async () => {
      wasStored = supabase.files.size;
      controller.abort();
      // The API learns about it while it waits for storage.
      await new Promise((resolve) => setTimeout(resolve, 300));
    };
    await expect(upload(["Somebody"], controller.signal)).rejects.toThrow();
    await expect.poll(() => supabase.files.size, { timeout: 2_000 }).toBe(0);
    expect(wasStored).toBe(1);
    expect(await saved()).toEqual(everything(0));
    supabase.state.afterStore = undefined;
    await expectOthersToWork("Somebody");
  });

  it("does not mistake a finished request body for a disconnection", async () => {
    // The body arrives at once, and its files are read long after that.
    expect(await upload(["SLOW one", "SLOW two", "three"])).toEqual(["ACCEPTED", "ACCEPTED", "ACCEPTED"]);
    expect(await saved()).toEqual(everything(3));
  });
});
