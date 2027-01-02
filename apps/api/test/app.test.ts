import {
  API_PREFIX,
  ApiErrorResponseSchema,
  buildPath,
  endpoints,
  HealthResponseSchema,
  type EndpointContract,
} from "@hireflow/shared";
import { currentUserFixture, fixtureIds } from "@hireflow/shared/fixtures";
import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { parseRequest } from "../src/middleware/validate.js";
import { testApp, testBackend } from "./helpers.js";

const ORIGIN = "http://localhost:3000";

describe("health", () => {
  it("matches the shared contract", async () => {
    const res = await request(testApp().app).get(buildPath(endpoints.getHealth));
    expect(res.status).toBe(200);
    expect(HealthResponseSchema.parse(res.body)).toMatchObject({
      aiMode: "mock",
      databaseConfigured: false,
    });
  });
});

describe("request IDs", () => {
  it("reuses a safe incoming ID and replaces an unsafe one", async () => {
    const { app } = testApp();
    const path = buildPath(endpoints.getHealth);
    const kept = await request(app).get(path).set("x-request-id", "client-id-123");
    expect(kept.headers["x-request-id"]).toBe("client-id-123");
    const replaced = await request(app).get(path).set("x-request-id", "bad id; drop");
    expect(replaced.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("CORS", () => {
  it("allows a configured origin and ignores others", async () => {
    const { app } = testApp();
    const path = buildPath(endpoints.getHealth);
    const allowed = await request(app).get(path).set("Origin", ORIGIN);
    expect(allowed.headers["access-control-allow-origin"]).toBe(ORIGIN);
    const denied = await request(app).get(path).set("Origin", "https://evil.example");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("allows the workspace header in a preflight", async () => {
    const res = await request(testApp().app)
      .options(buildPath(endpoints.createJob))
      .set("Origin", ORIGIN)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type,x-workspace-id");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-headers"]).toContain("x-workspace-id");
  });
});

describe("proposed endpoints", () => {
  const proposed = Object.entries(endpoints as Record<string, EndpointContract>).filter(
    ([, contract]) => contract.status === "proposed",
  );
  // Real sign-in and membership checks are covered in auth.test.ts.
  const backend = {
    ...testBackend(
      { workspaceMember: { count: async () => 1 } } as unknown as PrismaClient,
      "http://localhost:1",
    ),
    verifyToken: async () => currentUserFixture.user,
  };

  it.each(proposed)("%s answers 501", async (_name, contract) => {
    const path = `${API_PREFIX}${contract.path.replace(/:\w+/g, fixtureIds.job)}`;
    const method = contract.method.toLowerCase() as "get" | "post" | "patch" | "delete";
    const { app } = testApp({ backend });
    const res = await request(app)[method](path).set({
      Authorization: "Bearer a.b.c",
      "x-workspace-id": fixtureIds.workspace,
    });
    expect(res.status).toBe(501);
    expect(ApiErrorResponseSchema.parse(res.body).error.code).toBe("NOT_IMPLEMENTED");
  });
});

describe("errors", () => {
  const SECRET = "asha@example.com";

  function appWithRoutes() {
    const router = Router();
    router.post("/jobs", (req, res) => {
      res.status(201).json(parseRequest(endpoints.createJob, req).body);
    });
    router.get("/boom", () => {
      throw new Error(`Failed for ${SECRET}`);
    });
    return testApp({ router });
  }

  it("returns 404 in the shared error shape", async () => {
    const res = await request(testApp().app).get("/nope");
    expect(res.status).toBe(404);
    const { error } = ApiErrorResponseSchema.parse(res.body);
    expect(error.code).toBe("NOT_FOUND");
    expect(error.requestId).toBe(res.headers["x-request-id"]);
  });

  it("lists each invalid field", async () => {
    const res = await request(appWithRoutes().app)
      .post("/api/v1/jobs")
      .send({ title: " ", extra: true });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const paths = res.body.error.details.map((detail: { path: string }) => detail.path);
    expect(paths).toEqual(expect.arrayContaining(["body.title", "body.description", "body"]));
  });

  it("applies contract defaults to a valid body", async () => {
    const res = await request(appWithRoutes().app)
      .post("/api/v1/jobs")
      .send({ title: "Engineer", description: "Build things" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      title: "Engineer",
      description: "Build things",
      department: null,
      location: null,
    });
  });

  it("rejects malformed and oversized JSON", async () => {
    const { app } = testApp();
    const malformed = await request(app)
      .post("/api/v1/jobs")
      .set("content-type", "application/json")
      .send("{");
    expect(malformed.status).toBe(400);
    const oversized = await request(app)
      .post("/api/v1/jobs")
      .send({ description: "x".repeat(300 * 1024) });
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("hides unexpected error messages from the client and the logs", async () => {
    const { app, logs } = appWithRoutes();
    const res = await request(app).get("/api/v1/boom");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(logs.join("")).toContain("request failed");
    expect(logs.join("")).not.toContain(SECRET);
  });

  it("logs the route pattern, not IDs or query text", async () => {
    const { app, logs } = testApp();
    await request(app)
      .get(`/api/v1/candidates/${fixtureIds.candidate}?email=${SECRET}`)
      .set("x-workspace-id", fixtureIds.workspace);
    const output = logs.join("");
    expect(output).toContain("/candidates/:candidateId");
    expect(output).not.toContain(fixtureIds.candidate);
    expect(output).not.toContain(SECRET);
  });
});
