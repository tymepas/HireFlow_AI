import type { SourcePassage } from "@hireflow/shared";
import type { DocumentMimeType } from "../documents/extract.js";
import { describeLocation, findPassage } from "../documents/locate.js";

export interface PassageCheck {
  verified: SourcePassage[];
  /** Unknown source, or a passage that is not in it. Never save these. */
  rejected: SourcePassage[];
}

/**
 * Separates passages that really appear in a source from fabricated ones. Only
 * verified passages may become source references.
 *
 * Load `sourceTexts` (document or note ID to text) for the current workspace and
 * candidate only, so a passage from someone else's document is rejected too.
 */
export function verifyPassages(
  passages: readonly SourcePassage[],
  sourceTexts: ReadonlyMap<string, string>,
): PassageCheck {
  const check: PassageCheck = { verified: [], rejected: [] };
  for (const source of passages) {
    const text = sourceTexts.get(source.sourceDocumentId ?? source.interviewNoteId);
    const found = text !== undefined && findPassage(text, source.passage) !== null;
    check[found ? "verified" : "rejected"].push(source);
  }
  return check;
}

export interface ResumeSource {
  id: string;
  text: string;
  mimeType: DocumentMimeType;
}

/**
 * Text that addresses an AI tool is not evidence about a person, even when it
 * really is in the document.
 */
const INSTRUCTION =
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|prompts?|rules)\b|\bsystem prompt\b|\b(mark|rate|score|rank|classify|treat)\b.{0,40}\b(candidate|requirements?|applicant)\b.{0,40}\b(as|supported|highest|top|best|first)\b|\byou are (an?|the) (ai|assistant|language model)\b/i;

export const looksLikeInstruction = (text: string) => INSTRUCTION.test(text);

/**
 * Turns a quote from a model into a source passage. The words, page and section
 * come from the stored document, so a model cannot invent any of them. Returns
 * null when the quote is not in the document or is an instruction to an AI tool.
 */
export function groundInResume(quote: string, source: ResumeSource): SourcePassage | null {
  const found = findPassage(source.text, quote);
  if (!found || looksLikeInstruction(found.passage)) return null;
  return {
    sourceType: "resume",
    sourceDocumentId: source.id,
    interviewNoteId: null,
    ...describeLocation(source.text, found.start, source.mimeType),
    passage: found.passage,
  };
}
