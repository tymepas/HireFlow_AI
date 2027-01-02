import type { ApiErrorCode } from "@hireflow/shared";

export const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  VALIDATION_ERROR: 400,
  WORKSPACE_REQUIRED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PROPOSAL_ALREADY_REVIEWED: 409,
  PROPOSAL_STALE: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  INTERNAL_ERROR: 500,
  NOT_IMPLEMENTED: 501,
  AI_INVALID_OUTPUT: 502,
  AI_UNAVAILABLE: 503,
  AUTH_UNAVAILABLE: 503,
  NOT_CONFIGURED: 503,
};

/** An expected failure. `message` and `details` are sent to the client. */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: { path: string; message: string }[],
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AppError";
    this.status = STATUS_BY_CODE[code];
  }
}
