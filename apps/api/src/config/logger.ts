import pino, { type DestinationStream, type Logger } from "pino";
import type { Env } from "../schemas/env.js";

/**
 * Log identifiers and outcomes only. Never log request bodies, document text,
 * prompts, model output or candidate details. Redaction is a second line of
 * defence for fields that should not have been passed in the first place.
 */
const REDACTED_KEYS = [
  "authorization",
  "cookie",
  "apiKey",
  "password",
  "token",
  "secret",
  "ANTHROPIC_API_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "DATABASE_URL",
  "access_token",
  "refresh_token",
  "email",
  "phone",
  "displayName",
  "text",
  "passage",
  "fileName",
  "reviewerExplanation",
  "content",
  "body",
];

export function createLogger(
  env: Pick<Env, "NODE_ENV">,
  destination?: DestinationStream,
): Logger {
  const options = {
    level: env.NODE_ENV === "test" && !destination ? "silent" : "info",
    base: { service: "hireflow-api" },
    redact: {
      paths: REDACTED_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
      censor: "[redacted]",
    },
  };
  return destination ? pino(options, destination) : pino(options);
}
