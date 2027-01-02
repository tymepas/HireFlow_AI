import type { ApiErrorResponse } from "@hireflow/shared";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";
import { AppError } from "../utils/errors.js";

export const notFound: RequestHandler = () => {
  throw new AppError("NOT_FOUND", "This route does not exist");
};

/** Maps body-parser failures to client errors. Anything unknown stays a 500. */
function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const type = error instanceof Error && "type" in error ? error.type : undefined;
  switch (type) {
    case "entity.too.large":
      return new AppError("PAYLOAD_TOO_LARGE", "The request body is too large");
    case "entity.parse.failed":
      return new AppError("VALIDATION_ERROR", "The request body is not valid JSON");
    case "charset.unsupported":
    case "encoding.unsupported":
      return new AppError("UNSUPPORTED_MEDIA_TYPE", "The request encoding is not supported");
    default:
      return new AppError("INTERNAL_ERROR", "Something went wrong", undefined, { cause: error });
  }
}

/** Where an unexpected error came from, without its message, which may hold user data. */
function describeUnexpected(error: unknown) {
  if (!(error instanceof Error)) return { errorName: typeof error };
  const frames = error.stack?.split("\n").filter((line) => line.trimStart().startsWith("at "));
  return { errorName: error.name, stack: frames?.slice(0, 8).join("\n") };
}

export const errorHandler =
  (logger: Logger): ErrorRequestHandler =>
  (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const appError = toAppError(error);
    const { requestId } = res.locals;

    // These two are expected answers, and the request log already records them.
    const expected = appError.code === "NOT_IMPLEMENTED" || appError.code === "NOT_CONFIGURED";
    if (appError.status >= 500 && !expected) {
      logger.error(
        { requestId, code: appError.code, ...describeUnexpected(appError.cause ?? appError) },
        "request failed",
      );
    }

    const payload: ApiErrorResponse = {
      error: {
        code: appError.code,
        message: appError.message,
        requestId,
        ...(appError.details ? { details: appError.details } : {}),
      },
    };
    res.status(appError.status).json(payload);
  };
