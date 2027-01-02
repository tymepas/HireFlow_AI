/**
 * Keeps the mock agents' output inside the limits of their own schemas. Quotes
 * and descriptions are shortened differently: a quote must stay word for word in
 * the document, or it can no longer be found there.
 */

/** Enough for a few sentences. The schemas allow 2,000. */
export const MAX_QUOTE = 600;

/** The start of a text, cut between words, without anything added. Safe to quote. */
export function prefix(text: string, max: number): string {
  if (text.length <= max) return text.trim();
  const end = text.lastIndexOf(" ", max);
  return text.slice(0, end > 0 ? end : max).replace(/[\ud800-\udbff]$/, "").trim();
}

/** For descriptions, not quotes: shows that something was left out. */
export const clip = (text: string, max: number) =>
  text.trim().length <= max ? text.trim() : `${prefix(text.trim(), max - 1)}\u2026`;

/** A quotable part of a text around one position: all of it, one sentence, or a few words. */
export function excerpt(text: string, at: number, max = MAX_QUOTE): string {
  if (text.length <= max) return text.trim();
  let start = 0;
  let end = text.length;
  for (const match of text.matchAll(/[.!?]\s+/g)) {
    const next = match.index + match[0].length;
    if (next <= at) start = next;
    else {
      end = match.index + 1;
      break;
    }
  }
  if (end - start <= max) return text.slice(start, end).trim();
  if (at - start > max / 2) {
    const space = text.indexOf(" ", at - max / 2);
    start = space !== -1 && space < at ? space + 1 : at;
  }
  return prefix(text.slice(start, end), max);
}
