import {
  JobRequirementSchema,
  MAX_DISCARDED_EXCERPT,
  MAX_DISCARDED_SOURCES,
  type DiscardedSource,
  type JobRequirement,
} from "@hireflow/shared";
import { statementAt, type Span, type Statement } from "../documents/job-statement.js";
import { findPassage } from "../documents/locate.js";
import { isProtected } from "../queries/protected.js";
import { termsOf } from "../queries/terms.js";
import { isScaffolding } from "../queries/vocabulary.js";
import { clausesOf, exclusionsOf, headingCue, isRemark, type Clause } from "./requirement-cues.js";
import { looksLikeInstruction } from "./source-verification.service.js";

export type ExtractedRequirement = Pick<
  JobRequirement,
  "label" | "description" | "category" | "importance" | "sourceExcerpt"
>;
const ExtractedRequirementSchema = JobRequirementSchema.pick({
  label: true,
  description: true,
  category: true,
  importance: true,
  sourceExcerpt: true,
});

const MAX_LABEL = 200;
const MAX_EXCERPT = 2_000;

/** One line, without control characters, which PostgreSQL may refuse. */
const tidy = (text: string) => text.replace(/[\p{Cc}\s]+/gu, " ").trim();
const trimEnds = (text: string) => text.replace(/^[\s,;:\u2013-]+|[\s.,;:\u2013-]+$/gu, "");

/** Two labels with the same key name the same requirement. "C", "C++" and "C#" differ. */
const labelKey = (label: string) => label.normalize("NFKC").toLowerCase();

// --- Wording that must not be saved ---------------------------------------------

const LANGUAGE =
  "(?:arabic|bengali|chinese|mandarin|cantonese|czech|danish|dutch|english|finnish|french|german|greek|gujarati|hebrew|hindi|hungarian|indonesian|italian|japanese|kannada|korean|malayalam|marathi|norwegian|polish|portuguese|punjabi|romanian|russian|spanish|swedish|tamil|telugu|thai|turkish|ukrainian|urdu|vietnamese)";
const LANGUAGES = `${LANGUAGE}(?:(?:,? (?:and|or|and/or) |, ?|/)${LANGUAGE})*`;
/** Speaking a language is a skill. Being a native speaker, or "a German", is not. */
const LANGUAGE_SKILL = new RegExp(
  String.raw`\b(?:fluen(?:t|cy)|proficien(?:t|cy)|conversational|spoken|written|speaks?|speaking|reads?|reading|writes?|writing|knowledge|command)\b(?: (?:in|of|both|spoken|written|verbal|and|or|business|the)){0,4} ${LANGUAGES}\b(?! (?:candidates?|applicants?|people|persons?|nationals?|men|women|origin|citizens?|descent))` +
    String.raw`|\b${LANGUAGES} (?:(?:language )?(?:skills|proficiency|fluency)|translation|locali[sz]ation|\(?[abc][12]\b)`,
  "gi",
);

/** Ordinary work that isProtected() would stop, because its lists are made for questions. */
const ORDINARY_WORK = new RegExp(
  [
    String.raw`\b(?:under|over|below|above) \d{2,}\+? ?(?:ms|milliseconds?|seconds?|minutes?|hours?|days?|percent|%|years?'? (?:of |(?:\w+ )?experience))`,
    String.raw`\bmedical (?:devices?|records?|imaging|coding|billing|software|data|terminology|writing|equipment)\b`,
    String.raw`\bvisa (?:payments?|network|cards?|direct)\b`,
    String.raw`\b(?:older|oldest|younger|youngest) (?:versions?|browsers?|systems?|devices?|releases?|codebases?|software|hardware)\b|\b(?:young|old) gen(?:eration)? (?:gc|garbage|heap|collections?)\b`,
    String.raw`\bretir(?:e|es|ed|ing) (?:(?:the|our|old|legacy|outdated) )*(?:legacy|technical debt|systems?|services?|applications?|infrastructure)\b`,
    String.raw`\b(?:receivables?|payables?|invoice|debt|ar|ap) ag(?:e)?ing\b|\bag(?:e)?ing (?:reports?|analysis)\b`,
    String.raw`\b(?:product|font|device) famil(?:y|ies)\b|\bfamil(?:y|ies) of (?:products|devices|services)\b|\b(?:parent|sister) compan(?:y|ies)\b`,
    // Not before "and", because "Polish and hard-working" is about a person.
    String.raw`\bpolish(?= (?:the|our|user|ui|code|product|copy|designs?)\b)`,
    // Both together exclude nobody.
    String.raw`\b(?:s?he|his|hers?|him)(?: or |\/)(?:s?he|his|hers?|him)\b`,
  ].join("|"),
  "gi",
);
/** Work on AI tools, and on rules, is not an instruction to one. */
const ORDINARY_INSTRUCTION =
  /\bsystem prompt (?:design|engineering|writing|tuning|evaluation)\b|\b(?:override|overriding) (?:css|style|firewall|lint(?:er|ing)?|eslint|routing) rules\b/gi;

/** Whether any of these texts describes who a person is, or gives an AI tool orders. */
function isUnsafe(statement: string, ...others: string[]): boolean {
  // Full-width and invisible characters must not hide a word.
  const read = (text: string) =>
    tidy(text.normalize("NFKC").replace(/\p{Cf}/gu, "")).replace(/[\u2018\u2019]/g, "'");
  const asksForLanguage = read(statement).search(LANGUAGE_SKILL) !== -1;
  return [statement, ...others].map(read).some((text) => {
    if (looksLikeInstruction(text.replace(ORDINARY_INSTRUCTION, " "))) return true;
    const work = text.replace(ORDINARY_WORK, " ").replace(LANGUAGE_SKILL, " ");
    // A label can be just "German" when its sentence asks for "fluency in German".
    return isProtected(
      asksForLanguage ? work.replace(new RegExp(`^${LANGUAGES}(?: language)?$`, "i"), " ") : work,
    );
  });
}

// --- Labels ---------------------------------------------------------------------

interface Token {
  key: string;
  /** As written. */
  word: string;
  at: number;
  /** Numbers, levels and qualifications belong to the words next to them. */
  isBinding: boolean;
}

const NUMBERS: Record<string, string> = {
  two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
};
const BINDING = new Set(
  termsOf(
    `senior junior lead principal expert advanced basic intermediate beginner proficient fluent native strong deep solid
    extensive minimum maximum least most bachelor master phd doctorate mba diploma certified entry mid associate degree
    certification expertise proficiency fluency`,
  ),
);
/** Levels that are also said of people: "senior engineers". */
const RANKS = new Set(termsOf("senior junior lead principal"));

const CJK = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー`;
const TOKEN = new RegExp(
  [
    // "3-5 years" is not "5 years", and "5+" is not "5".
    String.raw`\d[\d.,]*(?:\s*(?:[-\u2013\u2014]|to)\s*\d[\d.,]*)?\+?%?(?![\p{L}\d])`,
    `[${CJK}]+`,
    // ".NET", "R&D", "Node.js" and "C++" are one word each.
    String.raw`(?:(?<![\p{L}\p{N}])\.(?=\p{L}))?(?:(?![${CJK}])[\p{L}\p{N}])(?:(?![${CJK}])[\p{L}\p{M}\p{N}\p{Join_Control}+#.]|&(?=\p{L}))*`,
  ].join("|"),
  "gu",
);
const IS_CJK = new RegExp(`^[${CJK}]+$`, "u");

function tokensOf(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const word = match[0].replace(/[.,]+$/, "");
    // The end of "Bachelor's".
    if (/^s$/i.test(word) && /['\u2019]/.test(text[match.index - 1] ?? "")) continue;
    const lower = word.normalize("NFKC").toLowerCase().replace(/\p{Cf}/gu, "");
    const number = /^\d/.test(lower) && !/\p{L}/u.test(lower.replace(/\s*to\s*/, "-"))
      ? lower.replace(/\s*(?:[-\u2013\u2014]|to)\s*/, "-").replace(/[.,]+(?=[-+%]|$)/g, "")
      : NUMBERS[lower];
    const key = number ?? (lower.startsWith(".") ? lower : (termsOf(lower)[0] ?? lower));
    tokens.push({ key, word, at: match.index, isBinding: number !== undefined || BINDING.has(key) });
  }
  return tokens;
}

/** Names that are also ordinary words: "Go" is not in "go the extra mile". */
const AMBIGUOUS = /^(?:Go|IT|US|C|R)$/;
const isSame = (wanted: Token, found: Token) =>
  IS_CJK.test(wanted.key)
    ? found.key.includes(wanted.key)
    : wanted.key === found.key && (!AMBIGUOUS.test(wanted.word) || wanted.word === found.word);

/** "Up to 5 years" and "over 5 years" are not "5 years". "At least" adds nothing to it. */
const LIMITS = new Set(["over", "under", "below", "above", "beyond", "than", "most", "maximum", "max", "up"]);
/** Whether a number still has the limit that the statement gives it. */
const keepsLimits = (wanted: readonly Token[], present: readonly Token[]) =>
  wanted.every((token) => {
    if (!/^\d/.test(token.key)) return true;
    const places = present.flatMap((other, index) => (isSame(token, other) ? [index] : []));
    return places.some((index) => {
      const before = present.slice(Math.max(0, index - 2), index).map(({ key }) => key);
      const limit = before.at(-1) === "to" ? before[0] : before.at(-1);
      return !limit || !LIMITS.has(limit) || wanted.some(({ key }) => key === limit);
    });
  });

/** Words that may stand between a number or level and what it is about: "5 years of experience with Java". */
const CONNECTING = new Set(
  "a an the of in with on for as using use used experience experienced skill skills knowledge working work some".split(" "),
);
const ARTICLES = new Set(["a", "an", "the"]);
const BREAK = /[,;:()[\]!?\u2013\u2014]|\.(?=\s|$)|\s-\s/;

const between = (text: string, from: Token, to: Token) => text.slice(from.at + from.word.length, to.at);
/** Whether nothing in the statement separates two words, apart from what the label has there too. */
function isJoined(gap: string, labelGap: string): boolean {
  if (BREAK.test(gap) && !BREAK.test(labelGap)) return false;
  const inLabel = new Set(tokensOf(labelGap).map(({ word }) => word.toLowerCase()));
  return tokensOf(gap).every(({ word }) => {
    const lower = word.toLowerCase();
    return CONNECTING.has(lower) || inLabel.has(lower);
  });
}

/**
 * Whether a label with a number or a level puts its words together as the statement does:
 * in the same order, in one clause, and with no other meaningful word between them. "10
 * years of experience helping banks migrate to Java" is not "10 years of Java". Labels
 * without a number or a level are not checked, so "Vue or React" may stand for "React or Vue".
 */
function isBoundTogether(
  label: string,
  wanted: readonly Token[],
  statement: string,
  clauses: readonly (readonly Token[])[],
): boolean {
  const [first, ...rest] = wanted;
  if (!first || !wanted.some(({ isBinding }) => isBinding)) return true;
  return clauses.some((present) =>
    present.some((token, start) => {
      if (!isSame(first, token)) return false;
      // "Assist senior engineers" does not ask for a senior engineer.
      if (RANKS.has(first.key)) {
        const before = statement.slice(present[0]?.at ?? 0, token.at).split(BREAK).at(-1) ?? "";
        if (!tokensOf(before).every(({ word }) => ARTICLES.has(word.toLowerCase()))) return false;
      }
      let at = start;
      return rest.every((target, index) => {
        const next = present.findIndex((other, position) => position > at && isSame(target, other));
        const from = present[at];
        const to = present[next];
        if (!from || !to) return false;
        at = next;
        return isJoined(between(statement, from, to), between(label, wanted[index] ?? first, target));
      });
    }),
  );
}

const OR = /(?<![\p{L}\p{N}])(?:or|oder|ou)(?![\p{L}\p{N}])|\//iu;
const ALTERNATIVES =
  /((?:[^\s,;()]+,\s+){0,10})([^\s,;()]+),?\s+(?:or|oder|ou)\s+(?:(?:an?|the)\s+)?([^\s,;()]+)/giu;
/** "React" on its own asks for more than "React or Vue". So does "React and Vue". */
function keepsAlternatives(label: string, wanted: readonly Token[], clause: string): boolean {
  if (OR.test(label) && !OR.test(clause)) return false;
  return [...clause.matchAll(ALTERNATIVES)].every(([, list = "", before = "", after = ""]) => {
    const items = tokensOf(`${list} ${before} ${after}`).filter(({ word }) => !isScaffolding(word));
    const named = items.filter((item) => wanted.some((token) => isSame(token, item)));
    return named.length === 0 || (named.length === items.length && (items.length < 2 || OR.test(label)));
  });
}

/** Words that name something, unless the label has no others. */
const tellingOf = (tokens: readonly Token[]) => {
  const telling = tokens.filter(({ word }) => !isScaffolding(word));
  return telling.length > 0 ? telling : tokens;
};

const shorten = (text: string) => {
  if (text.length <= MAX_LABEL) return text;
  const end = text.lastIndexOf(" ", MAX_LABEL - 1);
  return `${text.slice(0, end > 0 ? end : MAX_LABEL - 1).replace(/[\ud800-\udbff]$/, "")}\u2026`;
};

interface Support {
  label: string;
  /** False when the model's label named something that the statement does not. */
  isCategoryKnown: boolean;
  clauses: Clause[];
}

/**
 * Checks a label against the statement it came from. Every telling word must be there, and
 * outside any part that says "not required". When only some are, or when the label puts
 * them together differently, the statement's own words become the label. INVENTED means that
 * the statement is not about the label, and REFUSED that it does not ask for it.
 */
function supportFor(label: string, statement: string): Support | "INVENTED" | "REFUSED" {
  const clauses = clausesOf(statement);
  const isIn = (token: Token, { start, end }: Span) => token.at >= start && token.at < end;
  const present = tokensOf(statement);
  const wanted = tellingOf(tokensOf(label));
  const asked = clauses.filter(({ cue }) => cue !== "NEGATED");
  // "Python instead of Java" asks for Python. Only a label that says so too may name Java.
  const excluded = exclusionsOf(statement);
  const excludedByLabel = exclusionsOf(label);
  const isExcluded = (token: Token) => excluded.some((span) => isIn(token, span));
  const isExcludedByLabel = (token: Token) => excludedByLabel.some((span) => isIn(token, span));
  const named = wanted.flatMap((token) => {
    const places = present.filter((other) => isSame(token, other));
    return places.length > 0 ? [{ token, places }] : [];
  });
  if (named.length === 0) return "INVENTED";
  if (named.every(({ token }) => isExcludedByLabel(token))) return "REFUSED";
  const found = named.map(({ token, places }) =>
    places.filter(
      (place) =>
        asked.some((clause) => isIn(place, clause)) && (!isExcluded(place) || isExcludedByLabel(token)),
    ),
  );
  if (found.some((places) => places.length === 0)) return "REFUSED";

  // The clause with the most of the label, then others for the words it does not have.
  const score = (clause: Clause, tokens: Token[][]) =>
    tokens.filter((places) => places.some((token) => isIn(token, clause))).length;
  const used: Clause[] = [];
  let open = found;
  while (open.length > 0) {
    const [best] = asked
      .filter((clause) => !used.includes(clause))
      .sort((a, b) => score(b, open) - score(a, open));
    if (!best || score(best, open) === 0) break;
    used.push(best);
    open = open.filter((places) => !places.some((token) => isIn(token, best)));
  }
  const around = used.map(({ start, end }) => statement.slice(start, end)).join("; ");
  const isWhole =
    found.length === wanted.length &&
    isBoundTogether(
      label,
      wanted,
      statement,
      asked.map((clause) =>
        present.filter((token) => isIn(token, clause) && (!isExcluded(token) || excludedByLabel.length > 0)),
      ),
    ) &&
    keepsLimits(wanted, present) &&
    keepsAlternatives(label, wanted, around);
  if (isWhole) return { label, isCategoryKnown: true, clauses: used };
  const [main] = used;
  const own = main ? trimEnds(statement.slice(main.start, main.end)) : "";
  return !main || own === "" ? "REFUSED" : { label: shorten(own), isCategoryKnown: found.length === wanted.length, clauses: [main] };
}

// --- Requirements ---------------------------------------------------------------

export interface GroundedRequirements {
  requirements: ExtractedRequirement[];
  /** Everything that was returned and not kept, without repeats of something that was. */
  discarded: number;
  /** The part of `discarded` that the model made up, rather than the description. */
  invented: number;
  /** The passages in the description that the discarded ones quote, each once. */
  discardedSources: DiscardedSource[];
}

type Outcome = { kept: ExtractedRequirement } | "INVENTED" | "REFUSED";

/** The sentence or line that a model quoted, or the part of a long one with the quote in it. */
function discardedSourceAt(description: string, statement: Span, quote: Span): DiscardedSource {
  const truncated = statement.end - statement.start > MAX_DISCARDED_EXCERPT;
  const start =
    quote.end - statement.start > MAX_DISCARDED_EXCERPT ? quote.start : statement.start;
  const excerpt = description.slice(start, Math.min(statement.end, start + MAX_DISCARDED_EXCERPT));
  // Half of a character that takes two units is no text.
  return { start, truncated, excerpt: truncated ? excerpt.replace(/[\ud800-\udbff]$/, "") : excerpt };
}

function ground(item: ExtractedRequirement, description: string, statement: Statement): Outcome {
  const sourceExcerpt = description.slice(statement.start, statement.end);
  // Cutting it could cut off a "not", and the checks below are slow for a whole document.
  if (sourceExcerpt.length > MAX_EXCERPT) return "REFUSED";
  const text = tidy(sourceExcerpt);
  const label = trimEnds(tidy(item.label)) || tidy(item.label);
  // The model's own sentence is never saved. It is checked because an answer that contains
  // such wording was led astray, and its label cannot be trusted either.
  if (isUnsafe(text, label, item.description)) return "REFUSED";

  const support = supportFor(label, text);
  if (typeof support === "string") return support;
  const cues = support.clauses.map(({ cue }) => cue);
  const above = statement.heading === null ? null : headingCue(statement.heading);
  if (above === "NEGATED" && cues.every((cue) => cue === null)) return "REFUSED";

  let { importance } = item;
  if (cues.includes("PREFERRED") || above === "PREFERRED") importance = "PREFERRED";
  else if (cues.includes("REQUIRED")) importance = "REQUIRED";
  const parsed = ExtractedRequirementSchema.safeParse({
    label: support.label,
    description: text,
    // The category may be about what the model added, such as a PhD.
    category: support.isCategoryKnown ? item.category : "OTHER",
    importance,
    sourceExcerpt,
  });
  return parsed.success ? { kept: parsed.data } : "REFUSED";
}

/**
 * Keeps only what the description asks for. The excerpt is the whole sentence or line in the
 * description, the description is the same text on one line, and the label has no word that
 * is not in it, so a model can choose a requirement but not reword it.
 *
 * Discards what is not in the description, what it says is not needed, wording about who a
 * person is, and instructions to an AI tool. These checks are word rules: a person still
 * has to approve the result.
 *
 * Requirements with the same label are merged. If the description asks for it both as
 * required and as preferred, it is required, and the excerpt is the one that says so.
 */
export function groundRequirements(
  extracted: readonly ExtractedRequirement[],
  description: string,
): GroundedRequirements {
  const kept = new Map<string, ExtractedRequirement>();
  const counts = { INVENTED: 0, REFUSED: 0 };
  const sources = new Map<number, DiscardedSource>();
  for (const item of extracted) {
    const quote = findPassage(description, item.sourceExcerpt);
    const statement = quote && statementAt(description, quote, isRemark);
    const outcome = statement ? ground(item, description, statement) : "INVENTED";
    if (typeof outcome === "string") {
      counts[outcome] += 1;
      if (statement) {
        const source = discardedSourceAt(description, statement, quote);
        sources.set(source.start, source);
      }
      continue;
    }
    const key = labelKey(outcome.kept.label);
    const earlier = kept.get(key);
    // Replacing a value keeps its place in the order.
    if (!earlier || (earlier.importance === "PREFERRED" && outcome.kept.importance === "REQUIRED")) {
      kept.set(key, outcome.kept);
    }
  }
  return {
    requirements: [...kept.values()],
    discarded: counts.INVENTED + counts.REFUSED,
    invented: counts.INVENTED,
    discardedSources: [...sources.values()]
      .sort((a, b) => a.start - b.start)
      .slice(0, MAX_DISCARDED_SOURCES),
  };
}
