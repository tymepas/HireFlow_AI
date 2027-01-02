/**
 * Full-width letters and digits, other digits and every kind of dash, as plain
 * characters. Each one stays one character, so positions fit the original text.
 */
const plain = (text: string): string =>
  text.replace(/[^\x20-\x7e]/gu, (character) => {
    if (/[\u2010-\u2015\u2043\u2212\ufe58\ufe63\uff0d]/.test(character)) return "-";
    const simple = character.normalize("NFKC");
    // Some digits take two places. The second becomes a space without width.
    if (/^[\x20-\x7e]$/.test(simple)) return simple.padEnd(character.length, "\u200b");
    // Only that it is a digit matters here.
    return /\p{Nd}/u.test(character) ? "5".padEnd(character.length, "\u200b") : character;
  });

const NAME = String.raw`[\w.+-]*\w`;
const DOMAIN = String.raw`(?:[\w-]+\.)+[a-z]{2,}\b`;
const OPEN = String.raw`\s*[[({<]\s*`;
const CLOSE = String.raw`\s*[\])}>]\s*`;
/** Each needs more than an "@": "Kubernetes @ Spotify" and "@angular/core" are work. */
const CONTACTS = [
  // asha@example.com
  new RegExp(String.raw`${NAME}@${DOMAIN}`, "gi"),
  // asha @ example.com, in lower case. "Engineer @ Booking.com" is an employer.
  new RegExp(String.raw`\b[a-z0-9][a-z0-9._+-]*\s?@\s?${DOMAIN}`, "g"),
  // asha [at] example [dot] com, asha(at)example.com
  new RegExp(
    String.raw`${NAME}${OPEN}(?:at|a|@)${CLOSE}[\w-]+(?:(?:\.|${OPEN}(?:dot|\.)${CLOSE}|\s+dot\s+)[\w-]+)+`,
    "gi",
  ),
  // asha [at] example. "Engineer (at) Google" is an employer.
  new RegExp(String.raw`\b[a-z0-9][a-z0-9._+-]*${OPEN}at${CLOSE}[a-z0-9-]+\b`, "g"),
  // asha at example dot com
  new RegExp(String.raw`${NAME}\s+at\s+[\w-]+(?:\s+dot\s+[a-z]{2,})+\b`, "gi"),
  // Email: asha@intranet
  /(?<=\be-?mail\s*:\s*)[^\s,;|]+@[^\s,;|]+/gi,
  /(?:https?:\/\/)?(?:[\w-]+\.)*(?:linkedin\.com\/(?:in|pub|profile)|lnkd\.in)\/[^\s,;|)<>]*/gi,
];
/** A run of digits with the separators that phone numbers use. */
const NUMBER = /\+?\(?\d[\d\s()./_\u00b7\u200b-\u200f\u2060\ufeff-]{4,}\d/g;
const LABEL =
  /(?:phone|mobile|mob|cell|tel|telephone|call|whatsapp|contact|ph|e-?mail|linkedin)\b[\s.:#-]*$/i;

const YEAR = String.raw`(?:19|20)\d{2}`;
const MONTH = String.raw`(?:0?[1-9]|1[0-2])`;
const DAY = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
/** `group` is the number of the separator's group: 15.01.2019, but not 15.01/2019. */
const date = (group: number) =>
  [
    `${DAY}([./-])${MONTH}\\${group}${YEAR}`,
    String.raw`${YEAR}-${MONTH}-${DAY}`,
    String.raw`${MONTH}[./-]${YEAR}`,
    String.raw`${YEAR}[./-]${MONTH}(?!\d)`,
    YEAR,
  ].join("|");
/** "2019-2023", "01/2019 - 03/2023" and the like, and nothing else. */
const DATES = new RegExp(
  String.raw`^\(?(?:${date(1)})(?:\s*[\s/\-\u2010-\u2015]\s*(?:${date(2)}))?\)?$`,
);
const MIN_PHONE_DIGITS = 7;

/** Where a text has contact details. Dates of employment are not phone numbers. */
function findContacts(original: string): { start: number; end: number }[] {
  const text = plain(original);
  const phones = [...text.matchAll(NUMBER)].filter((match) => {
    const digits = match[0].replace(/\D/g, "").length;
    if (digits < MIN_PHONE_DIGITS) return false;
    return !DATES.test(match[0].trim()) || LABEL.test(text.slice(0, match.index));
  });
  return [...CONTACTS.flatMap((pattern) => [...text.matchAll(pattern)]), ...phones]
    .map((match) => {
      const end = match.index + match[0].length;
      // With the second half of a last digit that takes two places. See plain().
      return { start: match.index, end: end + (/^\u200b+/.exec(text.slice(end))?.[0].length ?? 0) };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .reduce<{ start: number; end: number }[]>((found, next) => {
      const last = found.at(-1);
      // The same address can fit two patterns.
      if (last && next.start < last.end) last.end = Math.max(last.end, next.end);
      else found.push(next);
      return found;
    }, []);
}

/**
 * The parts of a text around its contact details. Each part is still word for word
 * in the source, so it can be cited. An answer never repeats contact details: they
 * are on the candidate's own page.
 */
export function withoutContacts(text: string): string[] {
  const contacts = findContacts(text);
  if (contacts.length === 0) return [text];
  const parts: string[] = [];
  let from = 0;
  for (const { start, end } of [...contacts, { start: text.length, end: text.length }]) {
    if (start > from) parts.push(text.slice(from, start));
    from = Math.max(from, end);
  }
  return parts
    .map((part) =>
      part
        .replace(new RegExp(LABEL.source, "i"), "")
        .replace(/^[\s,;:|/()<>\u2022-]+|[\s,;:|/(<>\u2022-]+$/g, ""),
    )
    .filter((part) => /\p{L}/u.test(part));
}

/** For text that is not a quote, such as a summary. */
export const hideContacts = (text: string): string =>
  findContacts(text).reduceRight(
    (result, { start, end }) => `${result.slice(0, start)}[contact details removed]${result.slice(end)}`,
    text,
  );
