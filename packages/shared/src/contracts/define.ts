import type { z } from "zod";
import type { ApiErrorCode } from "../schemas/errors.js";

export const API_PREFIX = "/api/v1";
/**
 * Chooses which of the user's workspaces a request is for. It proves nothing: the
 * API checks membership in the database on every request.
 */
export const WORKSPACE_HEADER = "x-workspace-id";
export const REQUEST_ID_HEADER = "x-request-id";

/**
 * public: no sign-in. user: a verified access token. workspace: a verified access
 * token and membership of the workspace named in WORKSPACE_HEADER.
 */
export type EndpointAccess = "public" | "user" | "workspace";

export type FeatureOwner = "garvit" | "abhijit" | "shared";

export interface EndpointContract {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** Express-style path, relative to API_PREFIX. */
  path: string;
  summary: string;
  owner: FeatureOwner;
  /** Flip to "implemented" in the same change that mounts the real route. */
  status: "implemented" | "proposed";
  access: EndpointAccess;
  successStatus: 200 | 201 | 204;
  requestType: "none" | "json" | "multipart";
  params: z.ZodType | null;
  query: z.ZodType | null;
  /** For multipart requests this describes the text fields, not the files. */
  body: z.ZodType | null;
  /** Null for 204 responses. */
  response: z.ZodType | null;
  /** Errors beyond validation, access and server errors, which any endpoint can return. */
  errors: readonly ApiErrorCode[];
}

/** Keeps the literal and schema types of each endpoint. */
export const defineEndpoint = <const T extends EndpointContract>(contract: T): T => contract;

/** Fills `:name` segments and adds the prefix. Throws if a parameter is missing. */
export function buildPath(
  contract: Pick<EndpointContract, "path">,
  params: Readonly<Record<string, string>> = {},
): string {
  const path = contract.path.replace(/:(\w+)/g, (_match, name: string) => {
    const value = params[name];
    if (!value) throw new Error(`Missing path parameter "${name}" for ${contract.path}`);
    return encodeURIComponent(value);
  });
  return `${API_PREFIX}${path}`;
}
