import { ApiRequestError } from "@/lib/api-client";
import { JOB_FIELDS, type JobErrors } from "./create-job-input";

export type CreateJobFailure =
  /** The API refused the request, so it did not create a job. */
  | { kind: "refused"; fields: JobErrors; message: string | null }
  /** The job may exist: the request was sent, but no clear answer came back. */
  | { kind: "unconfirmed" };

/** Shown when the server names a field but does not say what is wrong with it. */
const NO_REASON = "The server did not accept this. Check it and try again.";

const refused = (message: string | null, fields: JobErrors = {}): CreateJobFailure => ({
  kind: "refused",
  fields,
  message,
});

/** Explains a failed request to create a job, without guessing what the server did. */
export function explainFailure(error: unknown): CreateJobFailure {
  // This includes a timeout.
  if (!(error instanceof ApiRequestError)) return { kind: "unconfirmed" };

  switch (error.code) {
    case "VALIDATION_ERROR":
      return invalid(error.details ?? []);
    case "UNAUTHENTICATED":
      return refused("Your sign-in was not accepted. Sign out, then sign in again to continue.");
    case "FORBIDDEN":
    case "WORKSPACE_REQUIRED":
      return refused(
        "You do not have access to this workspace. Ask your administrator to check your access.",
      );
    case "CONFLICT":
      return refused(
        "An earlier try already created a job, and its details are different. Check the list of jobs. If you still need this one, create it again.",
      );
    case "PAYLOAD_TOO_LARGE":
      return refused("This is too large for the server to accept. Shorten the description.");
    case "NOT_IMPLEMENTED":
      return refused("This server cannot create jobs yet.");
    case "NOT_CONFIGURED":
      return refused("This server is not set up to create jobs. Tell your administrator.");
    case "AUTH_UNAVAILABLE":
      return refused("Your sign-in could not be checked just now. Try again in a moment.");
  }

  // A proxy can refuse a request without using the API's error format.
  const { status } = error;
  if (status === 413) {
    return refused("This is too large for the server to accept. Shorten the description.");
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return refused("The server did not accept this request. Try again.");
  }
  // No answer, a server error, or a success that could not be read.
  return { kind: "unconfirmed" };
}

/** The API names fields as `body.title`. Anything else belongs to the whole form. */
function invalid(details: { path: string; message: string }[]): CreateJobFailure {
  const fields: JobErrors = {};
  const other: string[] = [];
  for (const { path, message } of details) {
    const [part, name] = path.split(".");
    const field = part === "body" ? JOB_FIELDS.find((known) => known === name) : undefined;
    const reason = message.trim();
    // The first message that says something.
    if (field) fields[field] = fields[field] || reason;
    else if (reason) other.push(reason);
  }
  for (const field of JOB_FIELDS) {
    if (fields[field] === "") fields[field] = NO_REASON;
  }
  if (other.length > 0) {
    return refused(`The server did not accept these details: ${other.join(" ")}`, fields);
  }
  const explained = Object.keys(fields).length > 0;
  return refused(explained ? null : "The server did not accept these details.", fields);
}
