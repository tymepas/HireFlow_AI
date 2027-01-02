import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env.js";

describe("loadEnv", () => {
  it("defaults to mock mode without any credentials", () => {
    expect(loadEnv({})).toMatchObject({
      PORT: 4000,
      AI_MODE: "mock",
      CORS_ORIGINS: ["http://localhost:3000"],
    });
  });

  it("does not guess the environment", () => {
    expect(loadEnv({}).NODE_ENV).toBeUndefined();
    expect(loadEnv({ NODE_ENV: "" }).NODE_ENV).toBeUndefined();
    expect(() => loadEnv({ NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });

  it("treats empty values as not set", () => {
    const env = loadEnv({ ANTHROPIC_API_KEY: "", DATABASE_URL: "", SUPABASE_URL: "" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.DATABASE_URL).toBeUndefined();
  });

  it("requires a key and a model in live mode", () => {
    expect(() => loadEnv({ AI_MODE: "live" })).toThrow(/ANTHROPIC_API_KEY[\s\S]*ANTHROPIC_MODEL/);
  });

  it("requires database and storage settings in production", () => {
    expect(() => loadEnv({ NODE_ENV: "production" })).toThrow(
      /DATABASE_URL[\s\S]*DATABASE_CA_CERT[\s\S]*SUPABASE_URL[\s\S]*SUPABASE_SERVICE_ROLE_KEY/,
    );
  });

  it("parses several origins and rejects wildcards and paths", () => {
    expect(
      loadEnv({ CORS_ORIGINS: "https://a.example, https://b.example" }).CORS_ORIGINS,
    ).toEqual(["https://a.example", "https://b.example"]);
    expect(() => loadEnv({ CORS_ORIGINS: "*" })).toThrow(/CORS_ORIGINS/);
    expect(() => loadEnv({ CORS_ORIGINS: "https://a.example/app" })).toThrow(/bare origin/);
  });

  it("never repeats a value in an error", () => {
    const secret = "not-a-url-super-secret";
    try {
      loadEnv({ DATABASE_URL: secret, PORT: "abc" });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toContain("DATABASE_URL");
      expect(String(error)).not.toContain(secret);
    }
  });
});
