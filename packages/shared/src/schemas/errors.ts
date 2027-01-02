import { z } from "zod";

export const ApiErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "WORKSPACE_REQUIRED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  /** The proposal was already approved or rejected. */
  "PROPOSAL_ALREADY_REVIEWED",
  /** The ledger item changed after the proposal was made. */
  "PROPOSAL_STALE",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "NOT_IMPLEMENTED",
  "AI_UNAVAILABLE",
  /** Access tokens cannot be checked right now. Retry. */
  "AUTH_UNAVAILABLE",
  /** This server has no Supabase or database settings. */
  "NOT_CONFIGURED",
  "AI_INVALID_OUTPUT",
  "INTERNAL_ERROR",
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

/** The only error shape the API returns, whatever the status code. */
export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    message: z.string(),
    requestId: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
