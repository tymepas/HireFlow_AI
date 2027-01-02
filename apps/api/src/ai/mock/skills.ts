import type { Statement } from "./statements.js";

export const KNOWN_SKILLS = [
  "TypeScript", "JavaScript", "Python", "Java", "Go", "Rust", "C#", "C++", "SQL", "PostgreSQL",
  "MySQL", "MongoDB", "Redis", "Kafka", "React", "Next.js", "Node.js", "Express", "Django",
  "Spring", "GraphQL", "Docker", "Kubernetes", "Terraform", "AWS", "Azure", "GCP", "Prisma",
  "Figma", "Excel", "Tableau",
];
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Tools whose names are also ordinary words or letters. They count only where the
 * words around them show that the tool is meant.
 */
const AMBIGUOUS: Record<string, { then: string; never?: string; before?: string }> = {
  go: {
    then: "apis?|apps?|applications?|backends?|binar(?:y|ies)|code|developer|engineer|language|microservices?|modules?|programming|programs?|routines?|servers?|services?|tooling",
    never: "to|the|above|beyond|live|further|ahead|out|back|after",
  },
  spring: {
    then: "apis?|applications?|batch|beans?|boot|cloud|data|developer|framework|microservices?|mvc|security|services?|webflux",
  },
  excel: {
    before: "microsoft|ms|advanced",
    then: "charts?|dashboards?|files?|formulas?|functions?|macros?|models?|pivots?|reports?|sheets?|skills|spreadsheets?|templates?|vba|workbooks?",
    never: "at|in",
  },
  express: {
    then: "apis?|apps?|applications?|backends?|framework|middleware|routes?|servers?",
    never: "ideas|my|themselves|delivery|interest",
  },
  react: {
    then: "apps?|applications?|components?|dashboards?|developer|front-?ends?|hooks?|interfaces?|native|pages?|query|router|screens?|testing|ui",
    never: "to|quickly|well|fast|calmly",
  },
  rust: {
    then: "apis?|backends?|cli|code|crates?|developer|engineer|libraries|modules?|programs?|services?|tooling",
    never: "removal|prevention|protection|proof|treatment",
  },
  swift: { then: "apps?|code|developer|packages?|ui", never: "response|delivery|action" },
  r: { then: "code|developer|language|packages?|programming|scripts?|shiny" },
  c: { then: "code|developer|language|libraries|programming" },
};
const isAmbiguous = (name: string) => Object.hasOwn(AMBIGUOUS, name.toLowerCase());

const anyOf = (names: readonly string[]) => names.map(escape).join("|");
const CERTAIN = new RegExp(
  `(?<![\\w+#])(?:${anyOf(KNOWN_SKILLS.filter((name) => !isAmbiguous(name)))})(?![\\w+#])`,
  "i",
);
const JOINED = String.raw`\s*(?:,|\/|&|\+|\band\b|\bor\b)\s*`;
const NAMES = `(?:${anyOf([...KNOWN_SKILLS].sort((a, b) => b.length - a.length))})`;
const AFTER_A_TOOL = new RegExp(`(?<![\\w+#])${NAMES}${JOINED}$`, "i");
const BEFORE_A_TOOL = new RegExp(`^${JOINED}${NAMES}(?![\\w+#])`, "i");
/** "Languages" can mean programming languages too. */
const SKILL_SECTION = /skills|technologies|competencies|languages/;
/** What may stand beside a name in a list of skills. */
const QUALIFIERS =
  /\b(?:advanced|basics?|beginner|expert|intermediate|proficient|strong|good|experience|knowledge|programming|familiar|learning|microsoft|ms|no|not|with|of|in|years?)\b|[\d.+%-]/gi;

/** Whether "Go", "Excel" or "Spring" at this position is the tool. */
function isTool(name: string, { text, section }: Statement, at: number): boolean {
  const rule = AMBIGUOUS[name.toLowerCase()];
  if (!rule) return true;
  const before = text.slice(0, at);
  const after = text.slice(at + name.length);
  const next = (words: string) => new RegExp(`^[\\s-]+(?:${words})\\b`, "i").test(after);

  // Alone in a list of skills: "Languages: go, rust (basic)".
  const item = `${/[^,;:|/()\u2022]*$/.exec(before)?.[0] ?? ""} ${/^[^,;:|/()\u2022]*/.exec(after)?.[0] ?? ""}`;
  const others = item.split(/\s(?:and|or|&)\s/).map((part) => part.replace(QUALIFIERS, "").trim());
  if (SKILL_SECTION.test(section) && others.every((part) => part === "" || CERTAIN.test(part))) return true;

  // Everywhere else it has to be written as a name.
  if (!/[A-Z]/.test(text[at] ?? "")) return false;
  if (next(rule.then) || /^\.js\b/i.test(after)) return true;
  if (rule.before && new RegExp(`\\b(?:${rule.before})\\s+$`, "i").test(before)) return true;
  if (rule.never && next(rule.never)) return false;
  if (CERTAIN.test(text) && (AFTER_A_TOOL.test(before) || BEFORE_A_TOOL.test(after))) return true;
  // "written in Go", but not "in Spring", which is a season.
  const preposition = name.toLowerCase() === "spring" ? /\b(?:using|with)\s+$/i : /\b(?:in|using|with)\s+$/i;
  const ends = /^\s*(?:$|[,.;:)&|])|^\s+(?:and|or|for|on|at|as|across|by|under|during|while|from)\b/i;
  return preposition.test(before) && ends.test(after);
}

/** Every position where a statement names this tool. Whole names only. */
export const findSkill = (name: string, statement: Statement): number[] =>
  [...statement.text.matchAll(new RegExp(`(?<![\\w+#])${escape(name)}(?![\\w+#@])`, "gi"))]
    .map((match) => match.index)
    .filter((at) => isTool(name, statement, at));

const SKILL_WORDS = new Set([
  ...KNOWN_SKILLS.map((name) => name.toLowerCase()),
  ...Object.keys(AMBIGUOUS),
]);
export const isSkillWord = (word: string) => SKILL_WORDS.has(word);

/** Whether one word of a statement means what a requirement means by it. */
export const isSameMeaning = (word: string, statement: Statement, at: number) =>
  !isAmbiguous(word) || isTool(word, statement, at);
