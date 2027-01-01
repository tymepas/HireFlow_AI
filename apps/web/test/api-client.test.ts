import { endpoints } from "@hireflow/shared";
import { fixtureIds, jobFixture } from "@hireflow/shared/fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/api-client";

const respond = (status: number, body?: unknown) => {
  const fetchMock = vi.fn(
    async (_url: URL, _init: RequestInit) =>
      new Response(body === undefined ? null : JSON.stringify(body), { status }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

afterEach(() => vi.unstubAllGlobals());

describe("apiRequest", () => {
  it("builds the request from the contract and returns validated data", async () => {
    const fetchMock = respond(200, { items: [jobFixture], nextCursor: null });
    const page = await apiRequest(endpoints.listJobs, {
      workspaceId: fixtureIds.workspace,
      query: { limit: 10 },
    });
    expect(page.items[0]?.title).toBe(jobFixture.title);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("http://localhost:4000/api/v1/jobs?limit=10");
    expect(new Headers(init?.headers).get("x-workspace-id")).toBe(fixtureIds.workspace);
  });

  it("turns an API error into a typed error", async () => {
    respond(409, {
      error: { code: "CONFLICT", message: "Changed", requestId: "request-1" },
    });
    await expect(
      apiRequest(endpoints.getJob, { params: { jobId: fixtureIds.job } }),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409, requestId: "request-1" });
  });

  it("rejects a response that breaks the contract", async () => {
    respond(200, { status: "fine" });
    await expect(apiRequest(endpoints.getHealth)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  it("reports an unreachable API", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(apiRequest(endpoints.getHealth)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("returns null for 204", async () => {
    respond(204);
    await expect(
      apiRequest(endpoints.deleteCandidate, { params: { candidateId: fixtureIds.candidate } }),
    ).resolves.toBeNull();
  });
});
