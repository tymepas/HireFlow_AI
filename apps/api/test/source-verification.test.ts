import {
  fixtureIds,
  interviewNoteFixture,
  ledgerAfterInterviewFixture,
  resumeText,
} from "@hireflow/shared/fixtures";
import { expect, it } from "vitest";
import { verifyPassages } from "../src/services/source-verification.service.js";

const texts = new Map<string, string>([
  [fixtureIds.resume, resumeText],
  [fixtureIds.note, interviewNoteFixture.text],
]);
const fromResume = (passage: string) => ({
  sourceType: "resume" as const,
  sourceDocumentId: fixtureIds.resume,
  interviewNoteId: null,
  page: 1,
  section: null,
  passage,
});

it("accepts every fixture source", () => {
  const sources = ledgerAfterInterviewFixture.items.flatMap((item) => item.sources);
  expect(verifyPassages(sources, texts)).toEqual({ verified: sources, rejected: [] });
});

it("rejects a fabricated passage", () => {
  const fake = fromResume("Led a team of 12 engineers.");
  expect(verifyPassages([fake], texts)).toEqual({ verified: [], rejected: [fake] });
});

it("rejects a passage from a source that was not supplied", () => {
  const other = { ...fromResume("Placeholder University"), sourceDocumentId: fixtureIds.job };
  expect(verifyPassages([other], texts).rejected).toEqual([other]);
});

it("tolerates whitespace, case and dash differences only", () => {
  const reflowed = fromResume("Software  developer,\nSample Logistics (Jun 2022 \u2013 Dec 2022)");
  expect(verifyPassages([reflowed], texts).verified).toHaveLength(1);
});
