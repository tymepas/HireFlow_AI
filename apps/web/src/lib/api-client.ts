import {
  ApiErrorResponseSchema,
  buildPath,
  WORKSPACE_HEADER,
  type ApiErrorCode,
  type EndpointContract,
} from "@hireflow/shared";
import type { z } from "zod";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(
  /\/+$/,
  "",
);

export class ApiRequestError extends Error {
  constructor(
    readonly code: ApiErrorCode | "NETWORK_ERROR" | "INVALID_RESPONSE",
    message: string,
    readonly status?: number,
    readonly requestId?: string,
    readonly details?: { path: string; message: string }[],
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

type Input<T> = T extends z.ZodType ? z.input<T> : undefined;
type Output<T> = T extends z.ZodType ? z.output<T> : null;

export type ApiResponse<C extends EndpointContract> = Output<C["response"]>;

export interface ApiRequestOptions<C extends EndpointContract> {
  params?: Input<C["params"]>;
  query?: Input<C["query"]>;
  /** Use FormData for multipart endpoints. */
  body?: Input<C["body"]> | FormData;
  workspaceId?: string;
  accessToken?: string;
  signal?: AbortSignal;
}

/**
 * Calls an endpoint from its shared contract and validates the response. Screens
 * should use `api` from useAuth() instead, which adds the token and workspace.
 */
export async function apiRequest<const C extends EndpointContract>(
  contract: C,
  options: ApiRequestOptions<C> = {},
): Promise<ApiResponse<C>> {
  const { params, query, body, workspaceId, accessToken, signal } = options;
  const url = new URL(
    `${API_URL}${buildPath(contract, params as Record<string, string> | undefined)}`,
  );
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const headers = new Headers();
  if (workspaceId) headers.set(WORKSPACE_HEADER, workspaceId);
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  const isForm = body instanceof FormData;
  // The browser sets the multipart boundary itself.
  if (body !== undefined && !isForm) headers.set("content-type", "application/json");

  let response: Response;
  try {
    response = await fetch(url, {
      method: contract.method,
      headers,
      ...(body === undefined ? {} : { body: isForm ? body : JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiRequestError("NETWORK_ERROR", "Could not reach the HireFlow API");
  }

  if (response.status === 204) return null as ApiResponse<C>;

  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const failure = ApiErrorResponseSchema.safeParse(payload);
    if (!failure.success) {
      throw new ApiRequestError("INVALID_RESPONSE", "The API sent an unexpected error", response.status);
    }
    const { code, message, requestId, details } = failure.data.error;
    throw new ApiRequestError(code, message, response.status, requestId, details);
  }

  const result = contract.response?.safeParse(payload);
  if (!result?.success) {
    throw new ApiRequestError(
      "INVALID_RESPONSE",
      "The API response does not match its contract",
      response.status,
    );
  }
  return result.data as ApiResponse<C>;
}
