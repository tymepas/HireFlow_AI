import { IdSchema } from "@hireflow/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const values = { title: "Engineer", department: "", location: "Pune", description: "Build APIs." };
const OWNER = "user-1:workspace-1";

/** A tab's session storage, which outlives a reload. */
function fakeStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (name: string) => items.get(name) ?? null,
    setItem: (name: string, value: string) => void items.set(name, value),
    removeItem: (name: string) => void items.delete(name),
  };
}
let storage: ReturnType<typeof fakeStorage>;
/** Loads the modules again, like a reload of the page. */
const reload = async () => {
  vi.resetModules();
  const [keys, draft] = await Promise.all([
    import("@/features/jobs/create-job-key"),
    import("@/features/jobs/create-job-draft"),
  ]);
  return { ...keys, ...draft };
};

beforeEach(() => {
  storage = fakeStorage();
  vi.stubGlobal("sessionStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

describe("the idempotency key", () => {
  it("is the same for the same details, also after a reload", async () => {
    const before = await reload();
    const key = before.keyFor(OWNER, values);
    expect(IdSchema.safeParse(key).success).toBe(true);
    expect(before.keyFor(OWNER, { ...values, title: " Engineer\n" })).toBe(key);
    expect((await reload()).keyFor(OWNER, { ...values })).toBe(key);
  });

  it("does not need HTTPS", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const { keyFor } = await reload();
    for (let index = 0; index < 50; index += 1) {
      const key = keyFor(OWNER, { ...values, title: `Engineer ${index}` });
      expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  it("differs for other details, another user and another workspace", async () => {
    const { keyFor } = await reload();
    const keys = [
      keyFor(OWNER, values),
      keyFor(OWNER, { ...values, title: "Designer" }),
      keyFor(OWNER, { ...values, department: "Pune", location: "" }),
      keyFor("user-2:workspace-1", values),
      keyFor("user-1:workspace-2", values),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is kept in the tab without the text of the job", async () => {
    (await reload()).keyFor(OWNER, values);
    const stored = [...storage.items.values()].join();
    for (const text of ["Engineer", "Pune", "Build"]) expect(stored).not.toContain(text);
  });

  it.each(["not json", "null", "[1]", '{"a":"b"}'])("ignores damaged storage: %s", async (damaged) => {
    (await reload()).keyFor(OWNER, values);
    for (const name of storage.items.keys()) storage.items.set(name, damaged);
    expect(IdSchema.safeParse((await reload()).keyFor(OWNER, values)).success).toBe(true);
  });

  it("works without storage, until the page is reloaded", async () => {
    vi.stubGlobal("sessionStorage", undefined);
    const { keyFor } = await reload();
    expect(keyFor(OWNER, values)).toBe(keyFor(OWNER, values));
  });
});

describe("requests and their keys", () => {
  it("a repeat after a lost answer and a reload uses the key of the first request", async () => {
    const lost = (await reload()).markSent(OWNER, values);
    const { markSent, markCreated } = await reload();
    const again = markSent(OWNER, values);
    expect(again.idempotencyKey).toBe(lost.idempotencyKey);
    // Once it is confirmed, the same details are a new job.
    markCreated(again);
    expect(storage.items.size).toBe(0);
    expect((await reload()).markSent(OWNER, values).idempotencyKey).not.toBe(lost.idempotencyKey);
  });

  it("a refusal keeps the key, because an earlier request may have worked", async () => {
    const { markSent, markRefused } = await reload();
    const first = markSent(OWNER, values);
    const second = markSent(OWNER, values);
    markRefused(second);
    expect(markSent(OWNER, values).idempotencyKey).toBe(first.idempotencyKey);
  });

  it("a conflict gives the key up, so that the next try can work", async () => {
    const { markSent, markConflict, readWarnings } = await reload();
    const first = markSent(OWNER, values);
    markConflict(first);
    expect(readWarnings(OWNER)).toEqual([]);
    expect(markSent(OWNER, values).idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it("a late success does not take the key of a newer request along", async () => {
    const { markSent, markCreated } = await reload();
    const first = markSent(OWNER, values);
    markCreated(markSent(OWNER, values));
    const deliberate = markSent(OWNER, values);
    expect(deliberate.idempotencyKey).not.toBe(first.idempotencyKey);
    markCreated(first);
    expect(markSent(OWNER, values).idempotencyKey).toBe(deliberate.idempotencyKey);
  });
});
