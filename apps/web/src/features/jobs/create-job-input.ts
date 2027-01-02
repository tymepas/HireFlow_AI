import { CreateJobRequestSchema, type CreateJobRequest } from "@hireflow/shared";

/** The API's limit on a description. A test checks that it matches the shared contract. */
export const DESCRIPTION_MAX = 50_000;

/** What the form holds, in the order the fields appear. */
export const JOB_FIELDS = ["title", "department", "location", "description"] as const;
export type JobField = (typeof JOB_FIELDS)[number];
export type JobValues = Record<JobField, string>;
export type JobErrors = Partial<Record<JobField, string>>;

const LABEL: Record<JobField, string> = {
  title: "Job title",
  department: "Department",
  location: "Location",
  description: "Job description",
};

export const formatCount = (count: number) => count.toLocaleString("en-IN");

/** Applies the API's own rules, so the form never accepts what the API would refuse. */
export function checkJob(
  values: JobValues,
): { ok: true; job: CreateJobRequest } | { ok: false; errors: JobErrors } {
  const result = CreateJobRequestSchema.safeParse({
    ...values,
    department: values.department.trim() || null,
    location: values.location.trim() || null,
  });
  if (result.success) return { ok: true, job: result.data };

  const errors: JobErrors = {};
  for (const issue of result.error.issues) {
    const field = JOB_FIELDS.find((name) => name === issue.path[0]);
    if (!field) continue;
    if (issue.code === "too_big") {
      errors[field] ??= `${LABEL[field]} must be ${formatCount(Number(issue.maximum))} characters or fewer.`;
    } else if (values[field].includes("\0")) {
      // The field looks filled in, so asking for text would be confusing.
      errors[field] ??= `${LABEL[field]} contains an unsupported hidden character. Remove it and try again.`;
    } else if (/\p{Surrogate}/u.test(values[field])) {
      errors[field] ??= `${LABEL[field]} contains a broken character, such as half an emoji. Remove it and try again.`;
    } else if (field === "department" || field === "location") {
      // Optional, and not empty, so it holds only characters that cannot be seen.
      errors[field] ??= `${LABEL[field]} has no visible text. Enter it again, or clear the field.`;
    } else {
      errors[field] ??= `Enter a ${LABEL[field].toLowerCase()}.`;
    }
  }
  return { ok: false, errors };
}

/** Reads a plain text job description in the browser. Nothing is uploaded. */
export async function readDescriptionFile(
  file: File,
): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const refuse = (message: string) => ({ ok: false as const, message });
  const tooLong = `This file is longer than ${formatCount(DESCRIPTION_MAX)} characters.`;

  // Some systems do not report a type for .txt files.
  const plainText = file.type === "" || file.type === "text/plain";
  if (!/\.txt$/i.test(file.name) || !plainText) return refuse("Choose a plain text (.txt) file.");
  // A UTF-8 character takes at most 4 bytes, so a larger file is not worth reading.
  if (file.size > DESCRIPTION_MAX * 4) return refuse(tooLong);

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return refuse("This file could not be read as text. Save it as UTF-8, or paste the text.");
  }
  // Another kind of file renamed to .txt.
  if (text.includes("\0")) return refuse("This file does not contain plain text.");

  text = text.replace(/\r\n?/g, "\n").trim();
  if (text === "") return refuse("There is no text in this file.");
  if (text.length > DESCRIPTION_MAX) return refuse(tooLong);
  return { ok: true, text };
}
