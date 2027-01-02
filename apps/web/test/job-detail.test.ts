import { JobStatusSchema } from "@hireflow/shared";
import { requirementFixtures } from "@hireflow/shared/fixtures";
import { describe, expect, it } from "vitest";
import { inOrder, isMissingJob, jobPlace, NO_REQUIREMENTS } from "@/features/jobs/job-detail";
import { ApiRequestError } from "@/lib/api-client";

describe("jobPlace", () => {
  it("joins what is known and leaves out what is not", () => {
    expect(jobPlace({ department: "Platform", location: "Bengaluru" })).toBe("Platform, Bengaluru");
    expect(jobPlace({ department: "Platform", location: null })).toBe("Platform");
    expect(jobPlace({ department: null, location: "Remote" })).toBe("Remote");
    expect(jobPlace({ department: null, location: null })).toBe("");
  });
});

describe("inOrder", () => {
  it("sorts by position without changing the response", () => {
    const shuffled = [...requirementFixtures].reverse();
    const before = [...shuffled];
    expect(inOrder(shuffled)).toEqual(requirementFixtures);
    expect(shuffled).toEqual(before);
  });
});

describe("NO_REQUIREMENTS", () => {
  it("gives each status its own explanation", () => {
    const notes = JobStatusSchema.options.map((status) => NO_REQUIREMENTS[status]);
    expect(new Set(notes).size).toBe(JobStatusSchema.options.length);
  });
});

describe("isMissingJob", () => {
  const invalid = (path: string) =>
    new ApiRequestError("VALIDATION_ERROR", "Invalid request", 400, "r1", [
      { path, message: "Invalid UUID" },
    ]);

  it("recognizes an unknown job and a malformed ID", () => {
    expect(isMissingJob(new ApiRequestError("NOT_FOUND", "Job not found", 404))).toBe(true);
    expect(isMissingJob(invalid("params.jobId"))).toBe(true);
  });

  it("leaves every other failure to be shown as an error", () => {
    expect(isMissingJob(invalid("headers.x-workspace-id"))).toBe(false);
    expect(isMissingJob(new ApiRequestError("VALIDATION_ERROR", "Invalid request", 400))).toBe(false);
    expect(isMissingJob(new ApiRequestError("FORBIDDEN", "No access", 403))).toBe(false);
    // A proxy's own 404 page says nothing about the job.
    expect(isMissingJob(new ApiRequestError("INVALID_RESPONSE", "Unexpected", 404))).toBe(false);
    expect(isMissingJob(new ApiRequestError("NETWORK_ERROR", "Could not reach the API"))).toBe(false);
    expect(isMissingJob(new Error("NOT_FOUND"))).toBe(false);
  });
});
