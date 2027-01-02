const EMAIL = /[^\s@<>()|,;]+\s?@\s?[^\s@<>()|,;]+/g;
/** A run of digits with the separators that phone numbers use. */
const NUMBER = /\+?\(?\d[\d\s()./\-\u2010-\u2015]{4,}\d/g;
const LABEL = /(?:phone|mobile|mob|cell|tel|telephone|call|whatsapp|contact|ph)\b[\s.:#-]*$/i;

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

/** Where a text has an email address or phone number. Dates of employment are not phone numbers. */
function findContacts(text: string): { start: number; end: number }[] {
  const emails = [...text.matchAll(EMAIL)];
  const phones = [...text.matchAll(NUMBER)].filter((match) => {
    const digits = match[0].replace(/\D/g, "").length;
    if (digits < MIN_PHONE_DIGITS) return false;
    return !DATES.test(match[0].trim()) || LABEL.test(text.slice(0, match.index));
  });
  return [...emails, ...phones]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }))
    .sort((a, b) => a.start - b.start);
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
