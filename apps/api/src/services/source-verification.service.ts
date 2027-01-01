import type { SourcePassage } from "@hireflow/shared";

/** Collapses whitespace and typographic variants that PDF extraction introduces. */
const normalize = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

export interface PassageCheck {
  verified: SourcePassage[];
  /** Unknown source, or a passage that is not in it. Never save these. */
  rejected: SourcePassage[];
}

/**
 * Separates passages that really appear in a source from fabricated ones. Only
 * verified passages may become source references. Page and section are not checked.
 *
 * Load `sourceTexts` (document or note ID to text) for the current workspace and
 * candidate only, so a passage from someone else's document is rejected too. If
 * a draft loses a passage, drop the draft or downgrade it to "unclear".
 */
export function verifyPassages(
  passages: readonly SourcePassage[],
  sourceTexts: ReadonlyMap<string, string>,
): PassageCheck {
  const check: PassageCheck = { verified: [], rejected: [] };
  for (const source of passages) {
    const text = sourceTexts.get(source.sourceDocumentId ?? source.interviewNoteId);
    const passage = normalize(source.passage);
    const found = text !== undefined && passage !== "" && normalize(text).includes(passage);
    check[found ? "verified" : "rejected"].push(source);
  }
  return check;
}
