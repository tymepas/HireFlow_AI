import type { EvidenceMappingInput, EvidenceSuggestion } from "../../agents/contracts.js";
import { readLines, withoutBullet } from "./text.js";

type Requirement = EvidenceMappingInput["requirements"][number];
interface SourceLine {
  sourceId: string;
  text: string;
}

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
const words = (text: string) =>
  (text.toLowerCase().match(/[a-z0-9][a-z0-9+#.]*/g) ?? [])
    .map((word) => word.replace(/\.+$/, ""))
    .map((word) => SYNONYMS[word] ?? word)
    .filter((word) => !COMMON_WORDS.has(word));

const HEDGED =
  /\b(helped|assisted|familiar|exposure|basic|beginner|learning|interested|some|no experience|not)\b/i;

const NUMBERS = "one two three four five six seven eight nine ten".split(" ");
const toNumber = (text: string) => Number(text) || NUMBERS.indexOf(text.toLowerCase()) + 1;
const YEARS = new RegExp(`\\b(\\d{1,2}|${NUMBERS.join("|")})\\+?\\s+years?\\b`, "i");
/** "Present" in a resume, fixed so that the mock always gives the same answer. */
const PRESENT_YEAR = 2027;
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const START =
  /\b(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? )?((?:19|20)\d{2})\s*(?:-|\u2013|to)\s*(?:[a-z]+\.? )?(?:(?:19|20)\d{2}|present|current|now)/i;

type Claim = Omit<EvidenceSuggestion, "requirementId" | "reason">;
const claim = (
  state: EvidenceSuggestion["state"],
  summary: string,
  lines: SourceLine[],
  conflictExplanation: string | null = null,
): Claim => ({
  state,
  summary,
  hasConflict: conflictExplanation !== null,
  conflictExplanation,
  sources: lines.map(({ sourceId, text }) => ({ sourceId, quote: text })),
});

/** Requirements such as "five years of backend experience". */
function mapYears(needed: number, lines: SourceLine[]): Claim | null {
  const stated = lines.find((line) => YEARS.test(line.text));
  const years = stated ? toNumber(YEARS.exec(stated.text)?.[1] ?? "") : 0;
  const starts = lines.flatMap((line) => {
    const match = START.exec(line.text);
    if (!match?.[2]) return [];
    const month = MONTHS.indexOf(match[1]?.toLowerCase() ?? "jan");
    return [{ line, at: Number(match[2]) + month / 12, label: match[0].split(/\s*(?:-|\u2013|to)\s*/)[0] }];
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

function mapTopic(requirement: Requirement, lines: SourceLine[]): Claim | null {
  const wanted = [...new Set(words(requirement.label))];
  const scored = lines
    .map((line) => {
      const present = new Set(words(line.text));
      return { line, hits: wanted.filter((word) => present.has(word)) };
    })
    .filter(({ hits }) => hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length);
  const best = scored[0];
  if (!best) return null;

  if (HEDGED.test(best.line.text)) {
    return claim("unclear", `This is mentioned, but the candidate's own role or level is not clear.`, [best.line]);
  }
  const clear = scored.filter(({ line }) => !HEDGED.test(line.text)).slice(0, 3);
  const covered = new Set(clear.flatMap(({ hits }) => hits));
  const uncovered = wanted.filter((word) => !covered.has(word));
  const cited = clear.map(({ line }) => line);
  // Alternatives such as "mentoring or leadership" need only one match.
  const met = uncovered.length === 0 || / or /i.test(requirement.label);
  return met
    ? claim("supported", `The documents describe ${requirement.label}.`, cited)
    : claim("partial", `The documents cover part of this. Not mentioned: ${uncovered.join(", ")}.`, cited);
}

/**
 * A rule-based stand-in for the Evidence Mapping agent. It compares words in the
 * actual documents with each requirement, so results depend on both. It does not
 * understand meaning, and says nothing about the quality of a live model.
 */
export function mockEvidenceMapping(input: EvidenceMappingInput): {
  suggestions: EvidenceSuggestion[];
} {
  const lines = [...input.notes, ...input.documents].flatMap(({ id, text }) =>
    readLines(text).map((line) => ({ sourceId: id, text: withoutBullet(line.text) })),
  );
  const suggestions = input.requirements.flatMap((requirement): EvidenceSuggestion[] => {
    const needed = YEARS.exec(`${requirement.label} ${requirement.description}`)?.[1];
    const found = needed ? mapYears(toNumber(needed), lines) : mapTopic(requirement, lines);
    const current = input.currentEvidence.find((item) => item.requirementId === requirement.id);
    if (!found || (current?.state === found.state && current.summary === found.summary)) return [];
    return [{ requirementId: requirement.id, ...found, reason: "Found in the candidate's documents" }];
  });
  return { suggestions };
}
