import { isHeading } from "../../documents/locate.js";

export interface Line {
  text: string;
  /** The nearest heading above, lowercased, or "" before the first one. */
  section: string;
}

/** Splits a document into lines and notes the section each one is in. */
export function readLines(text: string): Line[] {
  const lines: Line[] = [];
  let section = "";
  for (const raw of text.split(/[\n\f]/)) {
    const line = raw.trim();
    if (line === "") continue;
    if (isHeading(line)) {
      section = line.toLowerCase().replace(/:$/, "");
      continue;
    }
    // "Summary: Backend engineer" holds a heading and its text on one line.
    const [, label, rest] = /^([A-Za-z ]{4,30}):\s+(.+)$/.exec(line) ?? [];
    if (label && rest && isHeading(label)) {
      section = label.toLowerCase();
      lines.push({ text: rest, section });
    } else {
      lines.push({ text: line, section });
    }
  }
  return lines;
}

export const withoutBullet = (text: string) => text.replace(/^[-*\u2022\u25cf\u2013]\s*/, "");
