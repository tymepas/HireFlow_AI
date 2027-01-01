import type { AuthUser } from "@hireflow/shared";
import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { z } from "zod";
import { AppError } from "../utils/errors.js";

export type TokenVerifier = (token: string) => Promise<AuthUser>;

/** Claims every Supabase user token has. Service and anonymous tokens fail. */
const ClaimsSchema = z.object({
  sub: z.uuid(),
  role: z.literal("authenticated"),
  is_anonymous: z.literal(false).optional(),
  // Supabase sends an empty string when a user has no email address.
  email: z.email().nullable().catch(null).default(null),
});

const signInAgain = (cause?: unknown) =>
  new AppError("UNAUTHENTICATED", "Your session is not valid. Sign in again", undefined, { cause });

/**
 * Checks Supabase access tokens against the project's public signing keys. The
 * keys are fetched once and cached, so most requests need no call to Supabase.
 *
 * Only asymmetric algorithms are accepted, so a project still using the legacy
 * shared JWT secret must switch to signing keys first. A token stays valid until
 * it expires, even after sign-out. Removing workspace membership works at once.
 */
export function createTokenVerifier(supabaseUrl: string): TokenVerifier {
  const issuer = `${supabaseUrl.replace(/\/+$/, "")}/auth/v1`;
  const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));

  return async (token) => {
    let payload: unknown;
    try {
      ({ payload } = await jwtVerify(token, keys, {
        issuer,
        audience: "authenticated",
        algorithms: ["ES256", "RS256"],
        requiredClaims: ["sub", "exp"],
        clockTolerance: 5,
      }));
    } catch (error) {
      if (isTokenProblem(error)) throw signInAgain(error);
      throw new AppError("AUTH_UNAVAILABLE", "Sign-in cannot be checked right now", undefined, {
        cause: error,
      });
    }

    const claims = ClaimsSchema.safeParse(payload);
    if (!claims.success) throw signInAgain();
    return { id: claims.data.sub, email: claims.data.email };
  };
}

/** False for failures to load the signing keys, which are not the caller's fault. */
function isTokenProblem(error: unknown): boolean {
  if (error instanceof errors.JWKSTimeout || error instanceof errors.JWKSInvalid) return false;
  // jose reports an HTTP error from the key endpoint as a plain JOSEError.
  return error instanceof errors.JOSEError && error.code !== "ERR_JOSE_GENERIC";
}
