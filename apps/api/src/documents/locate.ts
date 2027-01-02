import { DOCX_MIME_TYPE, PAGE_BREAK, type DocumentMimeType } from "./extract.js";

/** Resume headings, used to name the section a passage is in. */
const HEADINGS =
  /^(professional |career |executive |personal |work |technical |core |key |selected |relevant |academic )?(summary|profile|objective|about( me)?|experience|employment( history)?|work history|skills|technologies|competencies|projects?|education|qualifications|certifications?|certificates|licen[cs]es|awards|publications|languages|volunteering|interests|references)( (and|&) [a-z ]{3,30})?:?$/i;

export const isHeading = (line: string) => line.length <= 50 && HEADINGS.test(line.trim());

/**
 * Lowercases text and evens out whitespace, quotes and dashes, which differ
 * between a PDF and a model's copy of it. `offsets` maps each normalized
 * character back to the original, so the source's own words can be stored.
 */
function normalize(text: string): { value: string; offsets: number[] } {
  let value = "";
  const offsets: number[] = [];
  let offset = 0;
  // Spaces at the start are dropped too. Looking at `value` itself here would be slow.
  let afterSpace = true;
  for (const character of text) {
    const code = character.charCodeAt(0);
    // Plain ASCII needs none of the work below, and it is most of every document.
    const mapped =
      code > 32 && code < 127
        ? character.toLowerCase()
        : character
            .normalize("NFKC")
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[\u201c\u201d]/g, '"')
            .replace(/[\u2010-\u2015\u2212]/g, "-")
            .replace(/\s+/g, " ")
            .toLowerCase();
    for (const unit of mapped) {
      if (!(unit === " " && afterSpace)) {
        value += unit;
        afterSpace = unit === " ";
        for (let i = 0; i < unit.length; i += 1) offsets.push(offset);
      }
    }
    offset += character.length;
  }
  return { value, offsets };
}

/** Many quotes are looked up in one document, and normalizing a long one is slow. */
let latest = { text: "", normalized: normalize("") };
function normalizeSource(text: string) {
  if (latest.text !== text) latest = { text, normalized: normalize(text) };
  return latest.normalized;
}

const isWordCharacter = (character: string | undefined) =>
  character !== undefined && /[\p{L}\p{N}]/u.test(character);

/** Finds whole words only, so "Java" is not found inside "JavaScript". */
function findWhole(text: string, passage: string): number {
  for (let at = text.indexOf(passage); at !== -1; at = text.indexOf(passage, at + 1)) {
    const end = at + passage.length;
    const startsInside = isWordCharacter(passage[0]) && isWordCharacter(text[at - 1]);
    const endsInside = isWordCharacter(passage.at(-1)) && isWordCharacter(text[end]);
    if (!startsInside && !endsInside) return at;
  }
  return -1;
}

export interface FoundPassage {
  /** Character offsets in the original text. */
  start: number;
  end: number;
  /** The source's own words, with line breaks turned into spaces. */
  passage: string;
}

/** Returns null unless the passage really appears in the text. */
export function findPassage(text: string, passage: string): FoundPassage | null {
  const source = normalizeSource(text);
  const wanted = normalize(passage).value.trim();
  if (wanted.length < 2) return null;
  const at = findWhole(source.value, wanted);
  if (at === -1) return null;

  const start = source.offsets[at] ?? 0;
  const last = source.offsets[at + wanted.length - 1] ?? start;
  const end = last + (String.fromCodePoint(text.codePointAt(last) ?? 32).length || 1);
  return { start, end, passage: text.slice(start, end).replace(/\s+/g, " ").trim() };
}

/**
 * Says where a passage is, from the document itself and never from a model. Pages
 * are given for PDFs only. Other formats have no fixed pages, so they get a
 * paragraph or line number instead.
 */
export function describeLocation(
  text: string,
  start: number,
  mimeType: DocumentMimeType,
): { page: number | null; section: string | null } {
  const lines = text.slice(0, start).split(/[\n\f]/);
  // The line the passage starts on may itself be the heading.
  const rest = text.slice(start).split(/[\n\f]/, 1)[0] ?? "";
  const all = [...lines.slice(0, -1), (lines.at(-1) ?? "") + rest];
  const heading = all.findLast(isHeading)?.trim().replace(/:$/, "") ?? null;

  if (mimeType === "application/pdf") {
    return { page: text.slice(0, start).split(PAGE_BREAK).length, section: heading };
  }
  const number = all.filter((line) => line.trim() !== "").length;
  const unit = mimeType === DOCX_MIME_TYPE ? "paragraph" : "line";
  return {
    page: null,
    section: heading
      ? `${heading}, ${unit} ${number}`
      : `${unit[0]?.toUpperCase()}${unit.slice(1)} ${number}`,
  };
}
