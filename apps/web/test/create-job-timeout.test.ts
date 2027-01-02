import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CREATE_TIMEOUT_MS, withTimeout } from "@/features/jobs/create-job-timeout";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("withTimeout", () => {
  it("passes on an answer or an error, and leaves no timer behind", async () => {
    await expect(withTimeout(async () => "answer")).resolves.toBe("answer");
    await expect(withTimeout(() => Promise.reject(new Error("refused")))).rejects.toThrow("refused");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up at the limit and ends the request", async () => {
    let signal: AbortSignal | undefined;
    // Like a step that ignores the signal, such as renewing the session.
    const outcome = withTimeout((given) => {
      signal = given;
      return new Promise(() => {});
    }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(CREATE_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect(await outcome).toMatchObject({ name: "TimeoutError" });
  });
});
