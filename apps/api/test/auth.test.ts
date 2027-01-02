import { buildPath, CurrentUserSchema, endpoints, type EndpointContract } from "@hireflow/shared";
import { fixtureIds } from "@hireflow/shared/fixtures";
import { generateKeyPair, SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTokenVerifier } from "../src/services/token-verifier.js";
import { testApp } from "./helpers.js";
import { seedFixtures, startTestDatabase, type TestDatabase } from "./support/database.js";
import { startFakeSupabase, type FakeSupabase } from "./support/fake-supabase.js";
import { testUsers } from "./support/users.js";

let supabase: FakeSupabase;
let database: TestDatabase;
let app: ReturnType<typeof testApp>["app"];
let logs: string[];

beforeAll(async () => {
  [supabase, database] = await Promise.all([
    startFakeSupabase(Object.values(testUsers)),
    startTestDatabase(),
  ]);
  await seedFixtures(database.prisma);
  ({ app, logs } = testApp({
    backend: { prisma: database.prisma, verifyToken: createTokenVerifier(supabase.url) },
  }));
}, 60_000);

afterAll(async () => {
  await Promise.all([supabase?.stop(), database?.stop()]);
});

const tokenFor = ({ id, email }: { id: string; email: string }) =>
  supabase.signToken({ sub: id, email });
const getMe = (authorization?: string) => {
  const call = request(app).get(buildPath(endpoints.getCurrentUser));
  return authorization ? call.set("Authorization", authorization) : call;
};

describe("access tokens", () => {
  it("identify the user and list only their workspaces", async () => {
    const res = await getMe(`Bearer ${await tokenFor(testUsers.recruiter)}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const me = CurrentUserSchema.parse(res.body);
    expect(me.user).toEqual({ id: testUsers.recruiter.id, email: testUsers.recruiter.email });
    expect(me.workspaces.map((workspace) => workspace.id)).toEqual([fixtureIds.workspace]);
  });

  it("work for someone without a workspace, who then sees none", async () => {
    const res = await getMe(`Bearer ${await tokenFor(testUsers.newcomer)}`);
    expect(res.status).toBe(200);
    expect(res.body.workspaces).toEqual([]);
  });

  const { id: sub } = testUsers.recruiter;
  const shared = new TextEncoder().encode("a-shared-secret-that-is-long-enough-for-hs256");
  const badTokens: [string, () => Promise<string | undefined>][] = [
    ["is missing", async () => undefined],
    ["is not a bearer token", async () => "Basic abc"],
    ["is malformed", async () => "Bearer not.a.token"],
    ["has expired", async () => `Bearer ${await supabase.signToken({ sub }, { expiresIn: "-1m" })}`],
    [
      "was signed by another key",
      async () => {
        const { privateKey } = await generateKeyPair("ES256");
        return `Bearer ${await supabase.signToken({ sub }, { key: privateKey })}`;
      },
    ],
    [
      "comes from another Supabase project",
      async () => `Bearer ${await supabase.signToken({ sub, iss: "https://other.example/auth/v1" })}`,
    ],
    [
      "is for another audience",
      async () => `Bearer ${await supabase.signToken({ sub, aud: "anon" })}`,
    ],
    [
      "belongs to a service role",
      async () => `Bearer ${await supabase.signToken({ sub, role: "service_role" })}`,
    ],
    [
      "belongs to an anonymous user",
      async () => `Bearer ${await supabase.signToken({ sub, is_anonymous: true })}`,
    ],
    ["has no user", async () => `Bearer ${await supabase.signToken({})}`],
    [
      "uses a shared-secret algorithm",
      async () =>
        `Bearer ${await new SignJWT({ sub, role: "authenticated" })
          .setProtectedHeader({ alg: "HS256", kid: "test-key" })
          .setIssuer(`${supabase.url}/auth/v1`)
          .setAudience("authenticated")
          .setExpirationTime("1h")
          .sign(shared)}`,
    ],
    [
      "is unsigned",
      async () => {
        const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const claims = { sub, role: "authenticated", aud: "authenticated", exp: 4_000_000_000 };
        return `Bearer ${encode({ alg: "none" })}.${encode(claims)}.`;
      },
    ],
  ];
  it.each(badTokens)("are refused when the token %s", async (_name, authorization) => {
    const res = await getMe(await authorization());
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("are never logged", async () => {
    const token = await tokenFor(testUsers.recruiter);
    await getMe(`Bearer ${token}`);
    expect(logs.join("")).not.toContain(token);
    expect(logs.join("")).not.toContain(testUsers.recruiter.email);
  });

  it("report an outage, not a bad session, when the signing keys cannot be loaded", async () => {
    // A new verifier has no cached keys.
    const fresh = testApp({
      backend: { prisma: database.prisma, verifyToken: createTokenVerifier(supabase.url) },
    });
    supabase.state.keysAvailable = false;
    try {
      const res = await request(fresh.app)
        .get(buildPath(endpoints.getCurrentUser))
        .set("Authorization", `Bearer ${await tokenFor(testUsers.recruiter)}`);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("AUTH_UNAVAILABLE");
    } finally {
      supabase.state.keysAvailable = true;
    }
  });
});

describe("every workspace endpoint", () => {
  const contracts = Object.entries(endpoints as Record<string, EndpointContract>).filter(
    ([, contract]) => contract.access === "workspace",
  );
  const call = (contract: EndpointContract, headers: Record<string, string>) => {
    const path = `/api/v1${contract.path.replace(/:\w+/g, fixtureIds.job)}`;
    const method = contract.method.toLowerCase() as "get" | "post" | "patch" | "delete";
    return request(app)[method](path).set(headers);
  };

  it.each(contracts)("%s needs a token, a workspace and membership", async (_name, contract) => {
    const workspace = { "x-workspace-id": fixtureIds.workspace };
    const anonymous = await call(contract, workspace);
    expect([anonymous.status, anonymous.body.error.code]).toEqual([401, "UNAUTHENTICATED"]);

    const member = { Authorization: `Bearer ${await tokenFor(testUsers.recruiter)}` };
    const unscoped = await call(contract, member);
    expect([unscoped.status, unscoped.body.error.code]).toEqual([400, "WORKSPACE_REQUIRED"]);

    const outsider = { Authorization: `Bearer ${await tokenFor(testUsers.outsider)}` };
    const denied = await call(contract, { ...outsider, ...workspace });
    expect([denied.status, denied.body.error.code]).toEqual([403, "FORBIDDEN"]);
  });

  it("gives the same answer for a workspace that does not exist", async () => {
    const headers = { Authorization: `Bearer ${await tokenFor(testUsers.outsider)}` };
    const real = await call(endpoints.listJobs, {
      ...headers,
      "x-workspace-id": fixtureIds.workspace,
    });
    const unknown = await call(endpoints.listJobs, { ...headers, "x-workspace-id": fixtureIds.job });
    expect(unknown.status).toBe(real.status);
    expect(unknown.body.error.message).toBe(real.body.error.message);
  });

  it("stops working as soon as membership is removed, even with a valid token", async () => {
    const member = { workspaceId: fixtureIds.workspace, userId: testUsers.newcomer.id };
    const headers = {
      Authorization: `Bearer ${await tokenFor(testUsers.newcomer)}`,
      "x-workspace-id": fixtureIds.workspace,
    };
    await database.prisma.workspaceMember.create({ data: member });
    expect((await call(endpoints.listEvidenceProposals, headers)).status).toBe(200);
    await database.prisma.workspaceMember.delete({ where: { workspaceId_userId: member } });
    expect((await call(endpoints.listEvidenceProposals, headers)).status).toBe(403);
  });
});

it("says so when sign-in is not configured", async () => {
  const res = await request(testApp().app).get(buildPath(endpoints.getCurrentUser));
  expect([res.status, res.body.error.code]).toEqual([503, "NOT_CONFIGURED"]);
});
