import { BULLET, MAX_HEADING, sectionOf } from "./job-sections.js";

/** Character offsets in the original text. */
export interface Span {
  start: number;
  end: number;
}

interface Line extends Span {
  /** Without the bullet and the spaces around it. */
  text: string;
  isBullet: boolean;
  indent: number;
}

function readLines(description: string): Line[] {
  const lines: Line[] = [];
  for (const match of description.matchAll(/[^\n\r\f\u2028\u2029]+/g)) {
    const raw = match[0];
    const text = raw.trim();
    if (text === "") continue;
    const indent = raw.length - raw.trimStart().length;
    const bullet = BULLET.exec(text)?.[0].length ?? 0;
    const start = match.index + indent + bullet;
    lines.push({
      start,
      end: match.index + indent + text.length,
      text: text.slice(bullet),
      isBullet: bullet > 0,
      indent,
    });
  }
  return lines;
}

/** "## Required", "**Required**" and "Required:" are the same heading. */
const cleanHeading = (text: string) => text.replace(/^[#*_\s]+|[*_:\s]+$/g, "");

function isHeading(lines: readonly Line[], index: number): boolean {
  const line = lines[index];
  if (!line || line.text.length > MAX_HEADING) return false;
  if (/:[*_\s]*$/.test(line.text)) return true;
  if (line.isBullet) return false;
  return (
    /^#|^\*\*.+\*\*$/.test(line.text) ||
    sectionOf(cleanHeading(line.text)) !== undefined ||
    (!/[.!?,;]$/.test(line.text) && lines[index + 1]?.isBullet === true)
  );
}

/** A line that ends like this goes on in the next one, however that begins. */
const UNFINISHED =
  /(?:[,&(/]|(?<![\p{L}\p{N}])(?:a|an|and|are|as|at|by|for|from|in|is|no|not|of|on|or|the|to|using|with))$/iu;
/** Shorter lines are usually whole, as in a list without bullets. */
const WRAPPED_LENGTH = 40;

/** Words before a full stop that do not end a sentence. */
const ABBREVIATION =
  /(?:^|[\s(])(?:e\.?g|i\.?e|vs|approx|incl|excl|min|max|no|dr|mr|mrs|ms|st|z\.\s?b|bzw|ca|\p{L}|(?:\p{L}{1,3}\.)+\p{L}{1,3})\.$/iu;

/** Where each sentence of a text ends, with the punctuation. */
function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  for (const match of text.matchAll(/[。！？]+|[.!?]+["'\u2019\u201d)\]]*(?=\s|$)/gu)) {
    const end = match.index + match[0].length;
    const next = /\S/u.exec(text.slice(end, end + 200))?.[0] ?? "";
    // "approx. 5 years" and "Kubernetes... not required" go on.
    if (/^\p{Ll}/u.test(next)) continue;
    if (match[0].startsWith(".") && ABBREVIATION.test(text.slice(Math.max(0, end - 20), end))) continue;
    ends.push(end);
  }
  if (ends.at(-1) !== text.length) ends.push(text.length);
  return ends;
}

/** Splits a text into sentences. The offsets are in that text. */
export function sentencesOf(text: string): Span[] {
  let start = 0;
  return sentenceEnds(text).flatMap((end) => {
    const from = start + (text.slice(start, end).length - text.slice(start, end).trimStart().length);
    start = end;
    return from < end ? [{ start: from, end }] : [];
  });
}

export interface Statement extends Span {
  /** The nearest heading above it, or null. */
  heading: string | null;
}

/**
 * Widens a passage to the whole sentences or lines it is in, so that it cannot leave out a
 * "not" or "is a plus". `isRemark` recognizes text that only comments on what is before it,
 * such as "Not required.", which then belongs to the statement too.
 */
export function statementAt(
  description: string,
  passage: Span,
  isRemark: (text: string) => boolean,
): Statement | null {
  const lines = readLines(description);
  let first = lines.findLastIndex((line) => line.start <= passage.start);
  // A passage can start at the bullet of the first line.
  if (first === -1 && lines.length > 0) first = 0;
  let last = lines.findLastIndex((line) => line.start < passage.end);
  if (first === -1 || last < first) return null;

  const continues = (index: number): boolean => {
    const line = lines[index];
    const previous = lines[index - 1];
    if (!line || !previous || line.isBullet) return false;
    // A blank line ends a paragraph.
    if (/\n[^\S\n]*\r?\n|\f/.test(description.slice(previous.end, line.start))) return false;
    if (isHeading(lines, index)) return false;
    if (isRemark(line.text)) return true;
    if (isHeading(lines, index - 1) || /[.!?:;。！？]$/u.test(previous.text)) return false;
    return (
      UNFINISHED.test(previous.text) ||
      (previous.text.length >= WRAPPED_LENGTH && /^[\p{Ll}(]/u.test(line.text))
    );
  };
  while (continues(first)) first -= 1;
  while (continues(last + 1)) last += 1;

  const from = lines[first];
  const to = lines[last];
  if (!from || !to) return null;
  const sentences = sentencesOf(description.slice(from.start, to.end)).map(({ start, end }) => ({
    start: start + from.start,
    end: end + from.start,
  }));
  let begin = Math.max(0, sentences.findLastIndex(({ start }) => start <= passage.start));
  let finish = Math.max(begin, sentences.findLastIndex(({ start }) => start < passage.end));
  const textOf = (index: number) => {
    const sentence = sentences[index];
    return sentence ? description.slice(sentence.start, sentence.end) : "";
  };
  while (finish + 1 < sentences.length && isRemark(textOf(finish + 1))) finish += 1;
  while (begin > 0 && isRemark(textOf(begin))) begin -= 1;

  let above = first - 1;
  while (
    above >= 0 &&
    !(isHeading(lines, above) && (!lines[above]?.isBullet || (lines[above]?.indent ?? 0) < from.indent))
  ) {
    above -= 1;
  }
  return {
    start: sentences[begin]?.start ?? from.start,
    end: sentences[finish]?.end ?? to.end,
    heading: above >= 0 ? cleanHeading(lines[above]?.text ?? "") : null,
  };
}
