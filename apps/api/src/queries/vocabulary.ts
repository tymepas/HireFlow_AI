import { termsOf } from "./terms.js";

/** Widely used tools. A job's own requirements add to this list. */
export const KNOWN_SKILLS = [
  "TypeScript", "JavaScript", "Python", "Java", "Go", "Rust", "C#", "C++", "SQL", "PostgreSQL",
  "MySQL", "MongoDB", "Redis", "Kafka", "React", "Next.js", "Node.js", "Express", "Django",
  "Spring", "GraphQL", "Docker", "Kubernetes", "Terraform", "AWS", "Azure", "GCP", "Prisma",
  "Figma", "Excel", "Tableau",
];

/** Kinds of work. Nothing here describes a person. */
const KNOWN_WORK =
  "accounting analytics api architecture automation backend billing cloud data database deployment design devops documentation engineering frontend incident infrastructure integration leadership learning library machine mentoring migration mobile monitoring payments performance pipeline production project queries reporting research sales schema security software support testing web";

/** Words that carry a question rather than its topic. */
const SCAFFOLDING = new Set(
  `a about all also an and any anyone applicant applicants are as at been by can candidate candidates could
  currently did do document documented documenting documents does entries entry ever evidence experience experienced
  find for from give had has have having hello help hi how in into is it item items job jobs know knowledge
  knows ledger ledgers list look many me mention mentioned mentioning mentions my of on or our out people person please pool
  profile profiles requirement requirements resume resumes role say says search show skill skills some tell
  that the their them there these they this to us use used uses using want was we were what when where
  which who whom whose will with work worked working would you your`.split(/\s+/),
);
export const isScaffolding = (word: string) => SCAFFOLDING.has(word.toLowerCase());

/** Status questions. Checked as whole phrases, so a stray "not" is never ignored. */
export const UNREAD =
  /\bun(?:processed|read)\b|(?:\b(?:have|has|are|is|were|was|could)\s*(?:not|n['’]t)|\b(?:not|never)|\byet to|\bwaiting to)\s+(?:yet\s+)?(?:been\s+|be\s+)?(?:processed|read|analy[sz]ed)\b(?:\s+yet)?/i;
export const CONFLICT =
  /\b(?:conflict(?:s|ing|ed)?|contradict(?:s|ory|ions?)?|disagree(?:s|ments?)?|inconsisten(?:t|cy|cies)|discrepanc(?:y|ies))\b/i;
export const STATE_WORDS = {
  unresolved: /\b(?:unresolved|outstanding|incomplete|gaps?|open)\b/i,
  missing: /\bmissing\b|\b(?:no|without) (?:approved )?evidence\b/i,
  unclear: /\b(?:unclear|vague|ambiguous)\b/i,
  partial: /\bpartial(?:ly)?\b/i,
  supported: /\b(?:supported|approved|confirmed)\b/i,
};
const STATUS_PHRASES = [UNREAD, CONFLICT, ...Object.values(STATE_WORDS)];

const everywhere = (pattern: RegExp) => new RegExp(pattern.source, "gi");
export const withoutStatus = (question: string) =>
  STATUS_PHRASES.reduce((text, pattern) => text.replace(everywhere(pattern), " "), question);

/** Splits into words without surrounding punctuation. Keeps "C++" and "Node.js". */
export const wordsOf = (text: string): string[] =>
  text
    .split(/[\s,;?!()"“”]+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+#]+$/gu, "").replace(/['’]s$/, ""))
    .filter((word) => word !== "");

/** The terms a question may search for: known skills, kinds of work and this job's requirements. */
export const vocabularyFor = (requirementTexts: string[]): ReadonlySet<string> =>
  new Set(termsOf([...KNOWN_SKILLS, KNOWN_WORK, ...requirementTexts].join(" ")));

/**
 * The words of a question that HireFlow cannot act on. Any result means the
 * question is not searched at all: answering only the part that was understood
 * would hide a condition, such as "friendly" in "friendly TypeScript developers".
 */
export function unsupportedWords(question: string, vocabulary: ReadonlySet<string>): string[] {
  const words = wordsOf(withoutStatus(question)).filter((word) => !isScaffolding(word));
  return [
    ...new Set(
      words.filter((word) => {
        const terms = termsOf(word);
        return terms.length === 0 || !terms.every((term) => vocabulary.has(term));
      }),
    ),
  ];
}
