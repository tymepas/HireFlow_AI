import { CreateJobRequestSchema } from "@hireflow/shared";
import { describe, expect, it } from "vitest";
import {
  checkJob,
  DESCRIPTION_MAX,
  readDescriptionFile,
  type JobValues,
} from "@/features/jobs/create-job-input";

const valid: JobValues = {
  title: "Backend Engineer",
  department: "",
  location: "",
  description: "Build APIs.",
};
const errors = (changes: Partial<JobValues>) => {
  const result = checkJob({ ...valid, ...changes });
  return result.ok ? {} : result.errors;
};

describe("checkJob", () => {
  it("trims the text and sends empty optional fields as null", () => {
    expect(checkJob({ ...valid, title: "  Backend Engineer ", location: " Pune " })).toEqual({
      ok: true,
      job: {
        title: "Backend Engineer",
        department: null,
        location: "Pune",
        description: "Build APIs.",
      },
    });
  });

  it.each(["", "  \n ", "\u200B\u200D \u2060"])("requires a title and a description, not %j", (blank) => {
    expect(errors({ title: blank, description: blank })).toEqual({
      title: "Enter a job title.",
      description: "Enter a job description.",
    });
  });

  it.each([
    ["title", 200, "Job title must be 200 characters or fewer."],
    ["department", 120, "Department must be 120 characters or fewer."],
    ["location", 120, "Location must be 120 characters or fewer."],
    ["description", 50_000, "Job description must be 50,000 characters or fewer."],
  ] as const)("limits %s to %i characters", (field, max, message) => {
    expect(errors({ [field]: "a".repeat(max) })).toEqual({});
    expect(errors({ [field]: "a".repeat(max + 1) })).toEqual({ [field]: message });
  });

  it.each([
    ["title", "Job title"],
    ["department", "Department"],
    ["location", "Location"],
    ["description", "Job description"],
  ] as const)("explains a NUL character in the %s", (field, label) => {
    const message = `${label} contains an unsupported hidden character. Remove it and try again.`;
    for (const text of ["Back\0end", "\0", " \0 "]) {
      expect(errors({ [field]: text })).toEqual({ [field]: message });
    }
  });

  it.each([
    ["title", "Job title"],
    ["department", "Department"],
    ["location", "Location"],
    ["description", "Job description"],
  ] as const)("explains half an emoji in the %s", (field, label) => {
    const message = `${label} contains a broken character, such as half an emoji. Remove it and try again.`;
    for (const text of ["Engineer \uD83D", "\uDC69"]) expect(errors({ [field]: text })).toEqual({ [field]: message });
    expect(errors({ [field]: "Engineer 👩‍💻" })).toEqual({});
  });

  it.each(["\u00AD", "\u3164", " \u200B "])("explains an optional field with only %j", (text) => {
    expect(errors({ department: text, location: text })).toEqual({
      department: "Department has no visible text. Enter it again, or clear the field.",
      location: "Location has no visible text. Enter it again, or clear the field.",
    });
    expect(errors({ title: text })).toEqual({ title: "Enter a job title." });
  });

  it("counts towards the same description limit as the API", () => {
    expect(CreateJobRequestSchema.shape.description.maxLength).toBe(DESCRIPTION_MAX);
  });
});

describe("readDescriptionFile", () => {
  const read = (content: BlobPart, name = "job.txt", type = "text/plain") =>
    readDescriptionFile(new File([content], name, { type }));
  // A bare regular expression inside toMatchObject passes for any text, so match explicitly.
  const refusal = (message: RegExp) => ({ ok: false, message: expect.stringMatching(message) });

  it("reads text, without the byte order mark or Windows line endings", async () => {
    expect(await read("\uFEFFRole\r\nBuild APIs – daily\r\n")).toEqual({
      ok: true,
      text: "Role\nBuild APIs – daily",
    });
  });

  it.each([
    ["JOB.TXT", "text/plain"],
    ["job.txt", ""],
  ])("accepts %s with type %j", async (name, type) => {
    expect(await read("Role", name, type)).toEqual({ ok: true, text: "Role" });
  });

  it.each([
    ["job.pdf", "application/pdf"],
    ["job.docx", ""],
    ["job.md", "text/plain"],
    ["job.txt", "application/pdf"],
  ])("refuses %s with type %j", async (name, type) => {
    expect(await read("Role", name, type)).toEqual(
      refusal(/^Choose a plain text \(\.txt\) file\.$/),
    );
  });

  it("refuses files without readable text", async () => {
    expect(await read(" \n ")).toEqual(refusal(/no text in this file/));
    expect(await read("PK\0\0")).toEqual(refusal(/does not contain plain text/));
  });

  it.each([
    ["Windows-1252 text", [0x43, 0x61, 0x66, 0xe9]],
    ["a character cut short", [0x52, 0xe2, 0x82]],
    ["UTF-16 text", [0xff, 0xfe, 0x52, 0x00]],
  ])("refuses %s, which is not valid UTF-8", async (_name, bytes) => {
    expect(await read(new Uint8Array(bytes))).toEqual(
      refusal(/could not be read as text\. Save it as UTF-8/),
    );
  });

  it("applies the description limit", async () => {
    expect(await read("é".repeat(DESCRIPTION_MAX))).toMatchObject({ ok: true });
    for (const length of [DESCRIPTION_MAX + 1, DESCRIPTION_MAX * 5]) {
      expect(await read("a".repeat(length))).toEqual(
        refusal(/longer than 50,000 characters/),
      );
    }
  });
});
