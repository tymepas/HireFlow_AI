import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";

/**
 * A local stand-in for the parts of Supabase that HireFlow uses: password sign-in,
 * token refresh, sign-out, public signing keys and private file storage. It issues
 * real ES256 tokens, so the API verifies them exactly as in production. It is not
 * Supabase: run `npm run supabase:check` against the real project as well.
 */
export interface FakeUser {
  id: string;
  email: string;
  password: string;
}

const BUCKET = { id: "documents", name: "documents", public: false };

export async function startFakeSupabase(users: FakeUser[], port = 0) {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "ES256", use: "sig" };
  const refreshTokens = new Map<string, FakeUser>();
  const files = new Map<string, { bytes: Buffer; type: string }>();
  const state = {
    keysAvailable: true,
    bucketPublic: false,
    storageAvailable: true,
    dataApi: { status: 200, body: {} as object },
    /** Called when a file has been stored, before the answer is sent. */
    afterStore: undefined as (() => Promise<void>) | undefined,
  };
  let url = "";

  const signToken = (claims: JWTPayload = {}, { expiresIn = "1h", key = privateKey } = {}) =>
    new SignJWT({ role: "authenticated", is_anonymous: false, ...claims })
      .setProtectedHeader({ alg: "ES256", kid: "test-key" })
      .setIssuer(claims.iss ?? `${url}/auth/v1`)
      .setAudience(claims.aud ?? "authenticated")
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(key);

  const startSession = async (user: FakeUser) => {
    const refresh_token = randomUUID();
    refreshTokens.set(refresh_token, user);
    return {
      access_token: await signToken({ sub: user.id, email: user.email }),
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token,
      user: {
        id: user.id,
        aud: "authenticated",
        role: "authenticated",
        email: user.email,
        app_metadata: {},
        user_metadata: {},
        created_at: "2027-01-02T09:00:00.000Z",
      },
    };
  };

  const app = express();
  app.use((req, res, next) => {
    res.set({
      "Access-Control-Allow-Origin": req.get("origin") ?? "*",
      "Access-Control-Allow-Headers": req.get("access-control-request-headers") ?? "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE",
    });
    if (req.method === "OPTIONS") res.status(204).end();
    else next();
  });

  app.get("/rest/v1/", (_req, res) => {
    res.status(state.dataApi.status).json(state.dataApi.body);
  });
  app.get("/auth/v1/.well-known/jwks.json", (_req, res) => {
    if (state.keysAvailable) res.json({ keys: [jwk] });
    else res.status(503).end();
  });
  app.post("/auth/v1/token", express.json(), async (req, res) => {
    const fail = (code: string, msg: string) =>
      res.status(400).json({ code, error_code: code, msg, message: msg });
    if (req.query.grant_type === "refresh_token") {
      const user = refreshTokens.get(req.body.refresh_token);
      refreshTokens.delete(req.body.refresh_token);
      if (!user) return fail("refresh_token_not_found", "Invalid Refresh Token");
      return res.json(await startSession(user));
    }
    const user = users.find(
      ({ email, password }) => email === req.body.email && password === req.body.password,
    );
    if (!user) return fail("invalid_credentials", "Invalid login credentials");
    return res.json(await startSession(user));
  });
  app.post("/auth/v1/logout", (_req, res) => void res.status(204).end());

  // Like a private bucket without policies: only the secret key gets in.
  app.use("/storage/v1", (req, res, next) => {
    if (req.get("apikey")?.startsWith("sb_secret_")) next();
    else res.status(400).json({ statusCode: "404", error: "not_found", message: "Not found" });
  });
  app.get("/storage/v1/bucket/:id", (req, res) => {
    if (req.params.id === BUCKET.id) res.json({ ...BUCKET, public: state.bucketPublic });
    else res.status(400).json({ statusCode: "404", error: "Not found", message: "Bucket not found" });
  });
  const raw = express.raw({ type: () => true, limit: "6mb" });
  app.post("/storage/v1/object/documents/*path", raw, async (req, res) => {
    const key = [req.params.path].flat().join("/");
    if (!state.storageAvailable) {
      res.status(500).json({ statusCode: "500", error: "Internal", message: "Unavailable" });
      return;
    }
    if (files.has(key)) {
      res.status(400).json({ statusCode: "409", error: "Duplicate", message: "Already exists" });
      return;
    }
    files.set(key, { bytes: req.body, type: req.get("content-type") ?? "" });
    await state.afterStore?.();
    res.json({ Id: randomUUID(), Key: `documents/${key}` });
  });
  app.get("/storage/v1/object/documents/*path", (req, res) => {
    const file = files.get([req.params.path].flat().join("/"));
    if (file) res.type(file.type).send(file.bytes);
    else res.status(400).json({ statusCode: "404", error: "not_found", message: "Not found" });
  });
  app.delete("/storage/v1/object/documents", express.json(), (req, res) => {
    const names: string[] = req.body.prefixes;
    res.json(names.filter((name) => files.delete(name)).map((name) => ({ name })));
  });

  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(port, "localhost", () => resolve(listening));
  });
  url = `http://localhost:${(server.address() as AddressInfo).port}`;

  return {
    url,
    state,
    files,
    signToken,
    endAllSessions: () => refreshTokens.clear(),
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
export type FakeSupabase = Awaited<ReturnType<typeof startFakeSupabase>>;
