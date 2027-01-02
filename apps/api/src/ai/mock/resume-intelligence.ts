import type { ResumeExtraction } from "../../agents/contracts.js";
import { KNOWN_SKILLS } from "../../queries/vocabulary.js";
import { clip, excerpt, prefix } from "./bounds.js";
import { findSkill } from "./skills.js";
import { readStatements } from "./statements.js";
import { readLines, withoutBullet, type Line } from "./text.js";

const DATES = /\(?\b((?:[A-Z][a-z]{2,8}\.? )?(?:19|20)\d{2})\s*(?:-|\u2013|to)\s*((?:[A-Z][a-z]{2,8}\.? )?(?:19|20)\d{2}|present|current|now)\)?/i;

const inSection = (lines: Line[], pattern: RegExp) => lines.filter((line) => pattern.test(line.section));
const limit = <T>(items: T[], count: number) => items.slice(0, count);
/** The limits of ResumeExtractionSchema, which a long resume would otherwise exceed. */
const MAX_NAME = 200;
const MAX_TEXT = 2_000;
const MAX_ROLE_TEXT = 4_000;

/** Skills the resume claims. Denied skills and plans to learn one are not claims. */
function findSkills(text: string): ResumeExtraction["skills"] {
  const statements = readStatements(text);
  return KNOWN_SKILLS.flatMap((name) => {
    const quotes = statements.flatMap((statement) => {
      const at = findSkill(name, statement).find((position) =>
        ["CLEAR", "LIMITED"].includes(statement.standingAt(position)),
      );
      return at === undefined ? [] : [statement.quoteAt(at)];
    });
    return quotes.length > 0 ? [{ name, quotes: limit([...new Set(quotes)], 3) }] : [];
  });
}

/**
 * A rule-based stand-in for the Resume Intelligence agent. It reads the actual
 * resume, so different resumes give different profiles, but it only understands
 * simple layouts. It says nothing about the quality of a live model.
 */
export function mockResumeIntelligence(input: { document: { text: string } }): ResumeExtraction {
  const { text } = input.document;
  const lines = readLines(text);
  const email = /(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]{0,180}\w/.exec(text)?.[0] ?? null;
  const phone = /(?:\+\d{1,3}[ -]?)?(?:\(\d{2,4}\)[ -]?)?\d{3,5}[ -]\d{3,4}(?:[ -]\d{3,4})?/.exec(text)?.[0] ?? null;
  const preamble = lines.filter((line) => line.section === "");
  const first = preamble[0]?.text ?? "";
  const isName = /^[\p{L}][\p{L}.'-]*(?: [\p{L}][\p{L}.'-]*){1,4}$/u.test(first);
  const displayName = isName && first.length <= MAX_NAME ? first : null;
  const second = preamble[1]?.text ?? "";
  const headline = displayName && /^[\p{L}][\p{L} ,/&-]{4,80}$/u.test(second) ? second : null;

  // A long paragraph is shortened, and only the part that is shown is quoted.
  const summary = limit(inSection(lines, /summary|profile|objective|about/), 2).map((line) => {
    const quote = prefix(line.text, MAX_TEXT / 2 - 2);
    return { quote, shown: quote.length < line.text.length ? `${quote}\u2026` : quote };
  });
  const experience: ResumeExtraction["experience"] = [];
  const experienceLines = inSection(lines, /experience|employment|work history/);
  for (const line of experienceLines) {
    const dates = DATES.exec(line.text);
    const role = dates && line.text.slice(0, dates.index).replace(/[\s|,(\u2013-]+$/, "");
    const [title, organization] = role?.split(/\s+at\s+|\s*\|\s*|,\s+/) ?? [];
    if (dates && title && organization) {
      experience.push({
        title: clip(title, MAX_NAME),
        organization: clip(organization, MAX_NAME),
        startDate: dates[1] ?? null,
        endDate: dates[2] ?? null,
        summary: null,
        quotes: [excerpt(line.text, dates.index)],
      });
    } else {
      const current = experience.at(-1);
      if (current) {
        current.summary = [current.summary, withoutBullet(line.text)].filter(Boolean).join(" ") || null;
      }
    }
  }

  const named = (text: string) => {
    const [name = "", ...rest] = text.split(/:\s+|\s+[-\u2013]\s+/);
    return {
      name: clip(name.trim() || text, MAX_NAME),
      summary: clip(rest.join(" - "), MAX_TEXT) || null,
    };
  };
  /** A bullet can be alone on its line in a PDF. It is not an entry. */
  const entries = (pattern: RegExp) =>
    inSection(lines, pattern)
      .map((line) => withoutBullet(line.text).trim())
      .filter((entry) => entry !== "");
  return {
    displayName,
    email,
    phone,
    headline,
    summary:
      summary.length > 0
        ? {
            text: summary.map(({ shown }) => shown).join(" "),
            quotes: [...new Set(summary.map(({ quote }) => quote))],
          }
        : null,
    skills: findSkills(text),
    experience: limit(experience, 30).map((role) => ({
      ...role,
      summary: role.summary && clip(role.summary, MAX_ROLE_TEXT),
    })),
    projects: limit(entries(/projects?/), 30).map((entry) => ({
      ...named(entry),
      quotes: [prefix(entry, MAX_TEXT)],
    })),
    education: entries(/education|qualifications/)
      .flatMap((entry) => {
        const [qualification, institution] = entry
          .replace(DATES, "")
          .split(/,\s+|\s+[-\u2013]\s+/)
          .map((part) => clip(part, MAX_NAME));
        return qualification && institution
          ? [{ qualification, institution, quotes: [prefix(entry, MAX_TEXT)] }]
          : [];
      })
      .slice(0, 15),
    certifications: limit(entries(/certific|licen/), 30).map((entry) => ({
      name: clip(entry, MAX_NAME),
      quotes: [prefix(entry, MAX_TEXT)],
    })),
  };
}
