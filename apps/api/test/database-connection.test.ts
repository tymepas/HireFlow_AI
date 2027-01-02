import { describe, expect, it } from "vitest";
import { cliDatabaseUrl, connectionConfig } from "../src/config/database-connection.js";
import { loadEnv } from "../src/config/env.js";
import { createPrismaClient } from "../src/repositories/prisma.js";
import { prismaCli, runTypeScript } from "./support/prisma-cli.js";
import { createAuthority, startTlsServer } from "./support/tls.js";

const REMOTE = "postgresql://u:p@db.example.com:5432/postgres";
const LOCAL = "postgresql://u:p@localhost:5432/postgres";
const VERIFIED = { ca: "CERT", rejectUnauthorized: true };
const UNVERIFIED = { rejectUnauthorized: false };
const STATUS = ["migrate", "status"];
const DEPLOY = ["migrate", "deploy"];
const config = (url: string, nodeEnv?: string, caCertificate?: string) =>
  connectionConfig(url, { nodeEnv, caCertificate });

describe("the rules for database connections", () => {
  it.each(["development", "test"])("allow an unverified remote server in %s", (nodeEnv) => {
    expect(config(REMOTE, nodeEnv).ssl).toEqual(UNVERIFIED);
  });

  it.each(["production", "staging", "", undefined])(
    "require a certificate for a remote server when NODE_ENV is %j",
    (nodeEnv) => {
      expect(() => config(REMOTE, nodeEnv)).toThrow(/DATABASE_CA_CERT is required/);
      expect(config(REMOTE, nodeEnv, "CERT").ssl).toEqual(VERIFIED);
    },
  );

  it("always verify when there is a certificate", () => {
    expect(config(REMOTE, "development", "CERT").ssl).toEqual(VERIFIED);
  });

  it.each(["localhost", "127.0.0.1", "[::1]"])("do not need TLS on %s", (host) => {
    for (const nodeEnv of ["development", "test", undefined]) {
      expect(config(`postgresql://u:p@${host}:5432/postgres`, nodeEnv).ssl).toBe(false);
    }
  });

  it("tell the Prisma CLI the same", () => {
    const sslFor = (url: string, nodeEnv?: string) =>
      new URL(cliDatabaseUrl(url, { nodeEnv }, () => "ca.pem")).search;
    expect(sslFor(LOCAL)).toBe("?sslmode=disable");
    expect(sslFor(REMOTE, "development")).toBe("?sslmode=require");
  });

  it("have no exception for localhost in production", () => {
    expect(() => config(LOCAL, "production")).toThrow(/DATABASE_CA_CERT is required/);
    expect(config(LOCAL, "production", "CERT").ssl).toEqual(VERIFIED);
  });

  it("do not treat a remote `host` parameter as local", () => {
    const url = `${LOCAL}?host=db.example.com`;
    expect(config(url, "development").ssl).toEqual(UNVERIFIED);
    expect(() => config(url)).toThrow(/DATABASE_CA_CERT is required/);
  });

  it.each(["sslmode=verify-full", "sslmode=verify-ca", "sslrootcert=ca.pem", "sslaccept=strict"])(
    "never weaken %s, not even on localhost",
    (parameter) => {
      for (const url of [REMOTE, LOCAL]) {
        for (const nodeEnv of ["development", "test", "production", undefined]) {
          expect(() => config(`${url}?${parameter}`, nodeEnv)).toThrow(/asks to verify the server/);
          expect(config(`${url}?${parameter}`, nodeEnv, "CERT").ssl).toEqual(VERIFIED);
        }
      }
    },
  );

  it.each([
    "ssl=0",
    "ssl=true",
    "sslmode=disable",
    "sslmode=no-verify",
    "sslaccept=accept_invalid_certs",
    "sslnegotiation=direct",
  ])(
    "cannot be turned off with %s",
    (parameter) => {
      // The driver lets the URL override the `ssl` setting, so nothing may be left in it.
      const { connectionString, ssl } = config(`${REMOTE}?${parameter}&a=1`, "production", "CERT");
      expect(connectionString).toBe(`${REMOTE}?a=1`);
      expect(ssl).toEqual(VERIFIED);

      const cli = new URL(
        cliDatabaseUrl(`${REMOTE}?${parameter}`, { nodeEnv: "production", caCertificate: "CERT" }, () => "ca.pem"),
      );
      expect(Object.fromEntries(cli.searchParams)).toEqual({
        sslmode: "require",
        sslaccept: "strict",
        sslcert: "ca.pem",
      });
    },
  );

  it("are the same in development with sslnegotiation=direct", () => {
    for (const [url, ssl] of [[REMOTE, UNVERIFIED], [LOCAL, false]] as const) {
      expect(config(`${url}?sslnegotiation=direct`, "development")).toEqual({ connectionString: url, ssl });
    }
  });

  it("never repeat the connection string in an error", () => {
    expect(() => config("postgresql://u:hunter2@db.example.com/postgres")).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("hunter2") }),
    );
  });
});

describe("real TLS connections", () => {
  const authority = createAuthority("Trusted Test CA");
  const otherAuthority = createAuthority("Other Test CA");

  const clients = {
    "the API": async (url: string, nodeEnv: string, caCertificate: string) => {
      const prisma = createPrismaClient(url, { nodeEnv, caCertificate, maxConnections: 1 });
      await prisma.$queryRaw`SELECT 1`.catch(() => undefined);
      await prisma.$disconnect();
    },
    "the Prisma CLI": (url: string, nodeEnv: string, caCertificate: string) =>
      // Any database command will do. This one only reads.
      prismaCli(STATUS, { DATABASE_URL: url, NODE_ENV: nodeEnv, DATABASE_CA_CERT: caCertificate }),
  };

  describe.each(Object.entries(clients))("from %s", (_name, connect) => {
    const cases = [
      ["log in to a server with a valid certificate", "localhost", authority, "login"],
      ["refuse a certificate from another authority", "localhost", otherAuthority, "connection"],
      ["refuse a certificate for another host name", "db.example.com", authority, "connection"],
    ] as const;

    it.each(cases)("%s", async (_title, host, trusted, reached) => {
      const server = await startTlsServer(authority.issue(host));
      const url = `postgresql://u:p@localhost:${server.port}/postgres`;
      await connect(url, "production", trusted.certificate);
      expect(server.reached()).toBe(reached);
      await connect(`${url}?sslmode=verify-full`, "development", trusted.certificate);
      expect(server.reached()).toBe(reached);
      await server.stop();
    }, 30_000);

    // The `pg` driver would replace the certificate settings with its own.
    it.each(cases)("%s, also with sslnegotiation=direct", async (_title, host, trusted, reached) => {
      for (const nodeEnv of ["production", "development"]) {
        const server = await startTlsServer(authority.issue(host));
        const url = `postgresql://u:p@localhost:${server.port}/postgres?sslnegotiation=direct`;
        await connect(nodeEnv === "production" ? url : `${url}&sslmode=verify-full`, nodeEnv, trusted.certificate);
        expect(server.reached()).toBe(reached);
        await server.stop();
      }
    }, 30_000);
  });

  it("are not attempted by the Prisma CLI when the certificate is missing", async () => {
    const server = await startTlsServer(authority.issue("localhost"));
    const url = `postgresql://u:hunter2@localhost:${server.port}/postgres`;
    const outputs = await Promise.all([
      prismaCli(STATUS, { DATABASE_URL: url, NODE_ENV: "production" }),
      prismaCli(DEPLOY, { DATABASE_URL: url, NODE_ENV: "production" }),
      prismaCli(STATUS, { DATABASE_URL: `${url}?sslmode=verify-full`, NODE_ENV: "development" }),
      // Forgetting NODE_ENV must not weaken a remote migration.
      prismaCli(DEPLOY, { DATABASE_URL: `${url}?host=db.example.com` }),
    ]);
    for (const output of outputs) {
      expect(output).toContain("DATABASE_CA_CERT");
      expect(output).not.toContain("hunter2");
    }
    expect(server.reached()).toBe("nothing");
    await server.stop();
  }, 30_000);

  // The name makes it a remote server. The `host` parameter leads to the test server.
  const remoteUrl = (port: number) =>
    `postgresql://u:hunter2@db.example.com:${port}/postgres?host=localhost`;

  it.each([
    ["the API server", ["src/server.ts"]],
    ["supabase:check", ["scripts/check-supabase.ts"]],
    ["access:grant", ["scripts/grant-access.ts", "11111111-1111-4111-8111-111111111111", "demo"]],
    ["the project scripts", ["scripts/demo-job.ts", "db.example.com", "demo"]],
  ])("are not attempted by %s without NODE_ENV and a certificate", async (_name, args) => {
    const server = await startTlsServer(authority.issue("localhost"));
    const output = await runTypeScript(args, {
      DATABASE_URL: remoteUrl(server.port),
      SUPABASE_URL: "http://127.0.0.1:1",
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test",
    });
    expect(output).toContain("DATABASE_CA_CERT is required");
    expect(output).not.toContain("hunter2");
    expect(server.reached()).toBe("nothing");
    await server.stop();
  }, 30_000);

  it.each([
    ["log in to a server with a valid certificate", "localhost", authority, "login"],
    ["refuse a certificate from another authority", "localhost", otherAuthority, "connection"],
    ["refuse a certificate for another host name", "db.example.com", authority, "connection"],
  ] as const)("without NODE_ENV %s", async (_title, host, trusted, reached) => {
    const server = await startTlsServer(authority.issue(host));
    const prisma = createPrismaClient(remoteUrl(server.port), {
      nodeEnv: loadEnv({}).NODE_ENV,
      caCertificate: trusted.certificate,
      maxConnections: 1,
    });
    await prisma.$queryRaw`SELECT 1`.catch(() => undefined);
    await prisma.$disconnect();
    expect(server.reached()).toBe(reached);
    await server.stop();
  });

  it("are not needed to validate the schema", async () => {
    const output = await prismaCli(["validate"], { DATABASE_URL: REMOTE, NODE_ENV: "production" });
    expect(output).toContain("is valid");
  }, 30_000);
});
