import type { EvidenceMappingInput, EvidenceSuggestion } from "../../agents/contracts.js";
import { isSameMeaning, isSkillWord } from "./skills.js";
import { readStatements, type Statement } from "./statements.js";

type Requirement = EvidenceMappingInput["requirements"][number];
interface SourceLine {
  sourceId: string;
  /** Word for word from the source. */
  text: string;
}
type SourceStatement = Statement & { sourceId: string };

const COMMON_WORDS = new Set(
  "a an and any are as at be been can demonstrated experience for has have hands in is knowledge least more of on or other our professional skill skills strong such the their to using with working year years"
    .split(" "),
);
/** Different words for the same thing. */
const SYNONYMS: Record<string, string> = {
  k8s: "kubernetes", postgres: "postgresql", js: "javascript", ts: "typescript",
  led: "lead", leadership: "lead", leading: "lead", managed: "lead",
  mentoring: "mentor", mentored: "mentor", coached: "mentor", onboard: "mentor", onboarded: "mentor",
  apis: "api", schemas: "schema", designed: "design", designing: "design",
  built: "build", building: "build", operations: "operate", operated: "operate", ran: "operate", running: "operate",
};
const wordsAt = (text: string) =>
  [...text.matchAll(/[a-z0-9][a-z0-9+#.]*/gi)]
    .map((match) => {
      const word = match[0].toLowerCase().replace(/\.+$/, "");
      return { word: SYNONYMS[word] ?? word, at: match.index };
    })
    .filter(({ word }) => !COMMON_WORDS.has(word));

const NUMBERS = "one two three four five six seven eight nine ten".split(" ");
const toNumber = (text: string) => Number(text) || NUMBERS.indexOf(text.toLowerCase()) + 1;
const YEARS = new RegExp(`\\b(\\d{1,2}|${NUMBERS.join("|")})\\+?\\s+years?\\b`, "i");
/** "Present" in a resume, fixed so that the mock always gives the same answer. */
const PRESENT_YEAR = 2027;
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const START =
  /\b(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? )?((?:19|20)\d{2})\s*(?:-|\u2013|to)\s*(?:[a-z]+\.? )?(?:(?:19|20)\d{2}|present|current|now)/i;

type Claim = Omit<EvidenceSuggestion, "requirementId" | "reason">;
function claim(
  state: EvidenceSuggestion["state"],
  summary: string,
  lines: SourceLine[],
  conflictExplanation: string | null = null,
): Claim {
  // The same words twice are one source, and one source cannot disagree with itself.
  const unique = new Map(lines.map((line) => [line.text.toLowerCase(), line]));
  const sources = [...unique.values()].map(({ sourceId, text }) => ({ sourceId, quote: text }));
  const conflict = sources.length > 1 ? conflictExplanation : null;
  return { state, summary, hasConflict: conflict !== null, conflictExplanation: conflict, sources };
}

/** Requirements such as "five years of backend experience". */
function mapYears(needed: number, statements: SourceStatement[]): Claim | null {
  const cite = ({ sourceId, quoteAt }: SourceStatement, at: number) => ({ sourceId, text: quoteAt(at) });
  const [stated] = statements.flatMap((statement) => {
    const match = YEARS.exec(statement.text);
    return match && statement.standingAt(match.index) !== "DENIED"
      ? [{ ...cite(statement, match.index), years: toNumber(match[1] ?? "") }]
      : [];
  });
  const years = stated?.years ?? 0;
  const starts = statements.flatMap((statement) => {
    const match = START.exec(statement.text);
    if (!match?.[2]) return [];
    const month = MONTHS.indexOf(match[1]?.toLowerCase() ?? "jan");
    const label = match[0].split(/\s*(?:-|\u2013|to)\s*/)[0];
    return [{ line: cite(statement, match.index), at: Number(match[2]) + month / 12, label }];
  });
  const earliest = starts.sort((a, b) => a.at - b.at)[0];
  const covered = earliest ? PRESENT_YEAR - earliest.at : 0;

  if (stated && earliest && years - covered > 1) {
    return claim(
      "unclear",
      "The total length of experience cannot be confirmed.",
      [stated, earliest.line],
      `The resume states ${years} years, but the earliest listed role starts in ${earliest.label}.`,
    );
  }
  if (stated) {
    return years >= needed
      ? claim("supported", `The resume states ${years} years of experience.`, [stated])
      : claim("partial", `The resume states ${years} years, fewer than the ${needed} asked for.`, [stated]);
  }
  return earliest
    ? claim("unclear", "Roles are listed, but the total experience is not stated.", [earliest.line])
    : null;
}

/** A quote, and which of the requirement's words it claims, hedges or denies. */
interface Passage extends SourceLine {
  clear: Set<string>;
  hedged: Set<string>;
  denied: Set<string>;
}

function findPassages(wanted: string[], statements: SourceStatement[]): Passage[] {
  const passages = new Map<string, Passage>();
  for (const statement of statements) {
    for (const { word, at } of wordsAt(statement.text)) {
      if (!wanted.includes(word) || !isSameMeaning(word, statement, at)) continue;
      const text = statement.quoteAt(at);
      const key = `${statement.sourceId} ${text}`;
      const passage = passages.get(key) ?? {
        sourceId: statement.sourceId,
        text,
        clear: new Set(),
        hedged: new Set(),
        denied: new Set(),
      };
      passages.set(key, passage);
      const standing = statement.standingAt(at);
      passage[standing === "CLEAR" ? "clear" : standing === "DENIED" ? "denied" : "hedged"].add(word);
    }
  }
  return [...passages.values()];
}

function mapTopic(requirement: Requirement, statements: SourceStatement[]): Claim | null {
  const { label } = requirement;
  const wanted = [...new Set(wordsAt(label).map(({ word }) => word))];
  // "Operated a warehouse" says nothing about "Kubernetes operations", so a
  // requirement that names a tool needs a passage that names it too.
  const tools = wanted.filter(isSkillWord);
  const key = tools.length > 0 ? tools : wanted;
  const has = (words: Set<string>) => key.some((word) => words.has(word));

  const passages = findPassages(wanted, statements);
  const clear = passages.filter((passage) => has(passage.clear)).sort((a, b) => b.clear.size - a.clear.size);
  const hedged = passages.filter((passage) => has(passage.hedged)).sort((a, b) => b.hedged.size - a.hedged.size);
  const denied = passages.find((passage) => has(passage.denied));
  const isDenied = (word: string) => passages.some((passage) => passage.denied.has(word));
  const undisputed = clear.some((passage) =>
    key.some((word) => passage.clear.has(word) && !isDenied(word)),
  );

  if (denied && !undisputed) {
    return clear[0]
      ? claim(
          "unclear",
          "The documents do not agree on this.",
          [clear[0], denied],
          `One passage mentions ${label}, but another says that the candidate has not done this.`,
        )
      : claim("unclear", "The documents say that the candidate has not done this.", [denied]);
  }
  const [best] = clear;
  const [vague] = hedged;
  if (vague && vague.hedged.size > (best?.clear.size ?? 0)) {
    return claim("unclear", "This is mentioned, but the candidate's own role or level is not clear.", [vague]);
  }
  if (!best) return null;
  const cited = clear.slice(0, 3);
  const covered = new Set(cited.flatMap((passage) => [...passage.clear]));
  const uncovered = wanted.filter((word) => !covered.has(word) || isDenied(word));
  // Alternatives such as "mentoring or leadership" need only one match.
  const met = uncovered.length === 0 || / or /i.test(label);
  return met
    ? claim("supported", `The documents describe ${label}.`, cited)
    : claim("partial", `The documents cover part of this. Not shown: ${uncovered.join(", ")}.`, cited);
}

/**
 * A rule-based stand-in for the Evidence Mapping agent. It compares words in the
 * actual documents with each requirement, so results depend on both. It notices
 * common ways to deny or limit a claim, but it does not understand meaning, and
 * says nothing about the quality of a live model.
 */
export function mockEvidenceMapping(input: EvidenceMappingInput): {
  suggestions: EvidenceSuggestion[];
} {
  const statements = [...input.notes, ...input.documents].flatMap(({ id, text }) =>
    readStatements(text).map((statement) => ({ ...statement, sourceId: id })),
  );
  const suggestions = input.requirements.flatMap((requirement): EvidenceSuggestion[] => {
    const needed = YEARS.exec(`${requirement.label} ${requirement.description}`)?.[1];
    const found = needed ? mapYears(toNumber(needed), statements) : mapTopic(requirement, statements);
    const current = input.currentEvidence.find((item) => item.requirementId === requirement.id);
    if (!found || (current?.state === found.state && current.summary === found.summary)) return [];
    return [{ requirementId: requirement.id, ...found, reason: "Found in the candidate's documents" }];
  });
  return { suggestions };
}
