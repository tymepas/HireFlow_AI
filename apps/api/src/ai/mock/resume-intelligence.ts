import type { ResumeExtraction } from "../../agents/contracts.js";
import { readLines, withoutBullet, type Line } from "./text.js";

const KNOWN_SKILLS = [
  "TypeScript", "JavaScript", "Python", "Java", "Go", "Rust", "C#", "C++", "SQL", "PostgreSQL",
  "MySQL", "MongoDB", "Redis", "Kafka", "React", "Next.js", "Node.js", "Express", "Django",
  "Spring", "GraphQL", "Docker", "Kubernetes", "Terraform", "AWS", "Azure", "GCP", "Prisma",
  "Figma", "Excel", "Tableau",
];
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (line: string, skill: string) =>
  new RegExp(`(?<![\\w+#])${escape(skill)}(?![\\w+#])`, "i").test(line);

const DATES = /\(?\b((?:[A-Z][a-z]{2,8}\.? )?(?:19|20)\d{2})\s*(?:-|\u2013|to)\s*((?:[A-Z][a-z]{2,8}\.? )?(?:19|20)\d{2}|present|current|now)\)?/i;

const inSection = (lines: Line[], pattern: RegExp) => lines.filter((line) => pattern.test(line.section));
const limit = <T>(items: T[], count: number) => items.slice(0, count);

/**
 * A rule-based stand-in for the Resume Intelligence agent. It reads the actual
 * resume, so different resumes give different profiles, but it only understands
 * simple layouts. It says nothing about the quality of a live model.
 */
export function mockResumeIntelligence(input: { document: { text: string } }): ResumeExtraction {
  const { text } = input.document;
  const lines = readLines(text);
  const email = /[\w.+-]+@[\w-]+\.[\w.-]*\w/.exec(text)?.[0] ?? null;
  const phone = /(?:\+\d{1,3}[ -]?)?(?:\(\d{2,4}\)[ -]?)?\d{3,5}[ -]\d{3,4}(?:[ -]\d{3,4})?/.exec(text)?.[0] ?? null;
  const preamble = lines.filter((line) => line.section === "");
  const first = preamble[0]?.text ?? "";
  const displayName = /^[\p{L}][\p{L}.'-]*(?: [\p{L}][\p{L}.'-]*){1,4}$/u.test(first) ? first : null;
  const second = preamble[1]?.text ?? "";
  const headline = displayName && /^[\p{L}][\p{L} ,/&-]{4,80}$/u.test(second) ? second : null;

  const summaryLines = limit(inSection(lines, /summary|profile|objective|about/), 2);
  const experience: ResumeExtraction["experience"] = [];
  const experienceLines = inSection(lines, /experience|employment|work history/);
  for (const line of experienceLines) {
    const dates = DATES.exec(line.text);
    const role = dates && line.text.slice(0, dates.index).replace(/[\s|,(\u2013-]+$/, "");
    const [title, organization] = role?.split(/\s+at\s+|\s*\|\s*|,\s+/) ?? [];
    if (dates && title && organization) {
      experience.push({
        title,
        organization,
        startDate: dates[1] ?? null,
        endDate: dates[2] ?? null,
        summary: null,
        quotes: [line.text],
      });
    } else {
      const current = experience.at(-1);
      if (current) {
        current.summary = [current.summary, withoutBullet(line.text)].filter(Boolean).join(" ");
      }
    }
  }

  const named = (line: Line) => {
    const [name = "", ...rest] = withoutBullet(line.text).split(/:\s+|\s+[-\u2013]\s+/);
    return { name: name.slice(0, 200), summary: rest.join(" - ") || null };
  };
  return {
    displayName,
    email,
    phone,
    headline,
    summary:
      summaryLines.length > 0
        ? {
            text: summaryLines.map((line) => line.text).join(" "),
            quotes: summaryLines.map((line) => line.text),
          }
        : null,
    skills: KNOWN_SKILLS.flatMap((name) => {
      const quotes = lines
        .filter((line) => mentions(line.text, name))
        .map((line) => withoutBullet(line.text));
      return quotes.length > 0 ? [{ name, quotes: limit(quotes, 3) }] : [];
    }),
    experience: limit(experience, 30),
    projects: limit(inSection(lines, /projects?/), 30).map((line) => ({
      ...named(line),
      quotes: [withoutBullet(line.text)],
    })),
    education: limit(inSection(lines, /education|qualifications/), 15).flatMap((line) => {
      const [qualification, institution] = withoutBullet(line.text)
        .replace(DATES, "")
        .split(/,\s+|\s+[-\u2013]\s+/);
      return qualification && institution
        ? [{ qualification, institution: institution.trim(), quotes: [line.text] }]
        : [];
    }),
    certifications: limit(inSection(lines, /certific|licen/), 30).map((line) => ({
      name: withoutBullet(line.text).slice(0, 200),
      quotes: [line.text],
    })),
  };
}
