import type { EvidenceState } from "@hireflow/shared";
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
  `a about all also an and any anyone applicant applicants are as at been both by can candidate candidates could
  did do document documented documenting documents does either entries entry ever evidence experience experienced
  find following for from give had has have having hello help hi how in into is it item items job jobs know knowledge
  knows ledger ledgers list look many me mention mentioned mentioning mentions my of on or our out people person please pool
  profile profiles requirement requirements resume resumes role say says search show skill skills some tell
  that the their them there these they this to us use used uses using want was we were what when where
  which who whom whose will with work worked working would you your`.split(/\s+/),
);
/** "IT" and "US" in capitals are not "it" and "us". Dropping them would widen the search. */
export const isScaffolding = (word: string) =>
  word !== "IT" && word !== "US" && SCAFFOLDING.has(word.toLowerCase());

/** Status questions. Checked as whole phrases, so a stray "not" is never ignored. */
const UNREAD =
  /\bun(?:processed|read)\b|(?:\b(?:have|has|are|is|were|was|could)\s*(?:not|n['’]t)|\b(?:not|never)|\byet to|\bwaiting to)\s+(?:yet\s+)?(?:been\s+|be\s+)?(?:processed|read|analy[sz]ed)\b(?:\s+yet)?/;
const CONFLICT =
  /\b(?:conflict(?:s|ing|ed)?|contradict(?:s|ory|ions?)?|disagree(?:s|ments?)?|inconsisten(?:t|cy|cies)|discrepanc(?:y|ies))\b/;
/** "No approved evidence" is one phrase. Reading "approved" on its own would reverse it. */
const NO_EVIDENCE =
  /\b(?:(?:do|does|did)(?:\s+not|n['’]t)\s+have(?:\s+any)?|no|without(?:\s+any)?)\s+(?:approved\s+)?evidence\b(?:\s+(?:(?:has|have)\s+been\s+|is\s+|was\s+)?approved\b)?|\bmissing(?:\s+approved\s+evidence)?\b/;
const STATES: [RegExp, EvidenceState[]][] = [
  // First, because the phrases below can be part of it.
  [NO_EVIDENCE, ["missing"]],
  [/\b(?:unresolved|outstanding|incomplete|gaps?|open)\b/, ["missing", "unclear", "partial"]],
  [/\b(?:unclear|vague|ambiguous)\b/, ["unclear"]],
  [/\bpartial(?:ly)?\b/, ["partial"]],
  [/\b(?:supported|approved|confirmed)\b/, ["supported"]],
];
const STATUS = new RegExp(
  [UNREAD, CONFLICT, ...STATES.map(([pattern]) => pattern)].map(({ source }) => `(${source})`).join("|"),
  "gi",
);

export interface QuestionStatus {
  isUnread: boolean;
  isConflict: boolean;
  states: EvidenceState[];
  /** Several statuses that are not simple alternatives, such as "no evidence gaps". */
  isUnclear: boolean;
  /** The question without its status phrases. */
  rest: string;
  /** The parts before and after them. Both are "" when there is no status. */
  before: string;
  after: string;
}

/** Reads each part of a question at most once, so that no phrase counts twice. */
export function readStatus(question: string, replacement = " "): QuestionStatus {
  const found: { kind: number; start: number; end: number }[] = [];
  const rest = question.replace(STATUS, (phrase: string, ...groups: unknown[]) => {
    const start = groups.find((group): group is number => typeof group === "number") ?? 0;
    found.push({
      kind: groups.findIndex((group) => typeof group === "string"),
      start,
      end: start + phrase.length,
    });
    return replacement;
  });
  const states = found.flatMap(({ kind }) => STATES[kind - 2]?.[1] ?? []);
  const isAlternative = found.every(({ start }, index) => {
    const previous = found[index - 1];
    return !previous || /^\s*(?:,\s*(?:or\s+)?|\s+or\s+)$/i.test(question.slice(previous.end, start));
  });
  const isUnread = found.some(({ kind }) => kind === 0);
  const isConflict = found.some(({ kind }) => kind === 1);
  return {
    isUnread,
    isConflict,
    states: [...new Set(states)],
    isUnclear: !isAlternative || [isUnread, isConflict, states.length > 0].filter(Boolean).length > 1,
    rest,
    before: question.slice(0, found[0]?.start ?? 0),
    after: question.slice(found.at(-1)?.end ?? question.length),
  };
}

/** Splits into words without surrounding punctuation. Keeps "C++" and "Node.js". */
export const wordsOf = (text: string): string[] =>
  text
    .split(/[\s,;?!()"“”]+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+#]+$/gu, "").replace(/['’]s$/, ""))
    .filter((word) => word !== "");

const KNOWN: ReadonlySet<string> = new Set(termsOf([...KNOWN_SKILLS, KNOWN_WORK].join(" ")));

/**
 * Words that change what a question means. A requirement often contains them, as in
 * "not for beginners", but that must never make "not" or "more than" a topic.
 */
const NEVER_A_TOPIC = new Set(
  termsOf(
    `aren but cannot don doesn didn except exclude excluding fewer first hasn haven isn lack lacking last least less more most
    neither never no nobody none nor not nothing only other than unless unlike wasn weren without`,
  ),
);

/**
 * The terms a question may search for: known skills, kinds of work and this job's
 * requirements. Questions about who somebody is are declined before this is used.
 */
export const vocabularyFor = (requirementTexts: string[]): ReadonlySet<string> => {
  const own = requirementTexts.flatMap(termsOf).filter((term) => !NEVER_A_TOPIC.has(term));
  return new Set([...KNOWN, ...own]);
};

const PERSON =
  /^(?:who|whom|whose|candidates?|applicants?|people|persons?|profiles?|resumes?|anyone|anybody|everyone|someone|somebody|them|they|these|those)$/i;
const IS = /^(?:is|are|was|were|be|been)$/i;
const HAS = /^(?:has|have|had|having|with)$/i;
const PLACE = /^(?:from|of|in|near|at)$/i;
const LINK = /^(?:a|an|the|and|or|as|all|any|both|either|some|that|which|who)$/i;
/** After "have", these show that it is about work: "have GST filing experience". */
const WORK = /^(?:experienced?|skills?|knowledge|evidence|documented|used?|using|work(?:ed|ing)?)$/i;
/** Ordinary question words that become a condition right before a person. */
const CONDITION = /^(?:it|us|experienced)$/i;

/**
 * Words used to say what a person is or has: "who is X", "is anyone X", "X people",
 * "people from X", "who has X". "Who mentions X", "who works with X" and "who has X
 * experience" are about work instead.
 */
function wordsAboutPeople(question: string): Set<string> {
  // A status such as "missing" is about evidence, so it ends the description.
  const words = wordsOf(readStatus(question, " mention ").rest);
  const about = new Set<string>();

  /** Reads on from a person, or from a verb at the start: "Is Asha X?" */
  const readOn = (from: number, start: "IS" | "HAS" | null) => {
    let verb = start;
    let group: string[] = [];
    const close = () => {
      for (const word of group) about.add(word);
      group = [];
    };
    for (const word of words.slice(from)) {
      if (IS.test(word)) verb = "IS";
      else if (HAS.test(word)) verb = "HAS";
      else if (PLACE.test(word)) verb ??= "IS";
      else if (/^(?:and|or)$/i.test(word)) close();
      else if (LINK.test(word)) continue;
      else if (verb && !isScaffolding(word)) group.push(word);
      else {
        if (verb === "HAS" && WORK.test(word)) group = [];
        break;
      }
    }
    close();
  };

  words.forEach((word, index) => {
    if (!PERSON.test(word)) return;
    const previous = words[index - 1] ?? "";
    const isObject = /^(?:tell|show|give|help|let)$/i.test(words[index - 2] ?? "");
    if (CONDITION.test(previous) && !isObject) about.add(previous);
    for (let i = index - 1; i >= 0 && !isScaffolding(words[i] ?? ""); i -= 1) about.add(words[i] ?? "");
    // "Are any candidates X?" has its verb first.
    let first = index - 1;
    while (/^(?:of|our|my)$/i.test(words[first] ?? "") || LINK.test(words[first] ?? "")) first -= 1;
    const verb = words[first] ?? "";
    readOn(index + 1, IS.test(verb) ? "IS" : /^(?:has|have|had)$/i.test(verb) ? "HAS" : null);
  });
  if (IS.test(words[0] ?? "") && !words.some((word) => PERSON.test(word))) readOn(1, "IS");
  return about;
}

/**
 * The words of a question that HireFlow cannot act on. Any result means the
 * question is not searched at all: answering only the part that was understood
 * would hide a condition, such as "friendly" in "friendly TypeScript developers".
 * A word from a requirement may be searched for, but not used to describe people,
 * so "Delhi office support" does not allow "Who is from Delhi?".
 */
export function unsupportedWords(question: string, vocabulary: ReadonlySet<string>): string[] {
  const aboutPeople = wordsAboutPeople(question);
  const words = wordsOf(readStatus(question).rest).filter(
    (word) => !isScaffolding(word) || aboutPeople.has(word),
  );
  return [
    ...new Set(
      words.filter((word) => {
        const terms = termsOf(word);
        const allowed = aboutPeople.has(word) ? KNOWN : vocabulary;
        return terms.length === 0 || !terms.every((term) => allowed.has(term));
      }),
    ),
  ];
}
