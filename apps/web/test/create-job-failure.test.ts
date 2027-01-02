import { describe, expect, it } from "vitest";
import { explainFailure } from "@/features/jobs/create-job-failure";
import { ApiRequestError } from "@/lib/api-client";

const failure = (
  code: ApiRequestError["code"],
  status?: number,
  details?: { path: string; message: string }[],
) => explainFailure(new ApiRequestError(code, "From the server", status, "request-1", details));

describe("explainFailure", () => {
  it("puts each message on its field, and keeps the first one", () => {
    expect(
      failure("VALIDATION_ERROR", 400, [
        { path: "body.title", message: "First" },
        { path: "body.title", message: "Second" },
        { path: "body.description", message: "Third" },
      ]),
    ).toEqual({
      kind: "refused",
      fields: { title: "First", description: "Third" },
      message: null,
    });
  });

  it.each(["body", "body.salary", "query.title", "title"])("shows %s on the form", (path) => {
    expect(failure("VALIDATION_ERROR", 400, [{ path, message: "Not allowed." }])).toEqual({
      kind: "refused",
      fields: {},
      message: "The server did not accept these details: Not allowed.",
    });
  });

  it.each(["", "  \n\t "])("never shows an empty message, such as %j", (message) => {
    const result = failure("VALIDATION_ERROR", 400, [{ path: "body.title", message }]);
    expect(result).toEqual({
      kind: "refused",
      fields: { title: "The server did not accept this. Check it and try again." },
      message: null,
    });
    expect(failure("VALIDATION_ERROR", 400, [{ path: "body", message }])).toEqual({
      kind: "refused",
      fields: {},
      message: "The server did not accept these details.",
    });
  });

  it("prefers a message that says something to an empty one", () => {
    expect(
      failure("VALIDATION_ERROR", 400, [
        { path: "body.title", message: " " },
        { path: "body.title", message: " Too vague. " },
        { path: "body", message: "" },
        { path: "body", message: "Unknown key." },
      ]),
    ).toEqual({
      kind: "refused",
      fields: { title: "Too vague." },
      message: "The server did not accept these details: Unknown key.",
    });
  });

  it("always says something, even without details", () => {
    expect(failure("VALIDATION_ERROR", 400)).toMatchObject({ message: expect.any(String) });
  });

  it.each([
    ["UNAUTHENTICATED", 401],
    ["WORKSPACE_REQUIRED", 400],
    ["FORBIDDEN", 403],
    ["CONFLICT", 409],
    ["PAYLOAD_TOO_LARGE", 413],
    ["NOT_IMPLEMENTED", 501],
    ["NOT_CONFIGURED", 503],
    ["AUTH_UNAVAILABLE", 503],
    // The browser could not renew the session, so there is no status.
    ["AUTH_UNAVAILABLE", undefined],
    // A proxy's own answer, which is not in the API's format.
    ["INVALID_RESPONSE", 413],
    ["INVALID_RESPONSE", 429],
  ] as const)("%s (%s) is a refusal", (code, status) => {
    expect(failure(code, status)).toEqual({
      kind: "refused",
      fields: {},
      message: expect.any(String),
    });
  });

  it.each([
    ["NETWORK_ERROR", undefined],
    ["INTERNAL_ERROR", 500],
    ["INVALID_RESPONSE", 201],
    ["INVALID_RESPONSE", 502],
    ["INVALID_RESPONSE", 503],
  ] as const)("%s (%s) does not say whether the job exists", (code, status) => {
    expect(failure(code, status)).toEqual({ kind: "unconfirmed" });
  });

  it("does not guess about an error it does not know", () => {
    expect(explainFailure(new TypeError("boom"))).toEqual({ kind: "unconfirmed" });
    expect(explainFailure(new DOMException("Too slow", "TimeoutError"))).toEqual({
      kind: "unconfirmed",
    });
  });
});
