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
/** Interview notes are sentences, so they say "never used it" where a resume says nothing. */
const DENIED =
  /\b(never|no|not|none|neither|without|cannot|lacks?|(?:has|have|had|did|does|do|is|was|were|could|would|ca)n['\u2019]t)\b/i;
const VAGUE = /\b(a bit|a little|briefly|somewhat|maybe|probably|watched|observed)\b/i;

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
function mapYears(needed: number, lines: SourceLine[], subject = "The resume"): Claim | null {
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
      `${subject} states ${years} years, but the earliest listed role starts in ${earliest.label}.`,
    );
  }
  if (stated) {
    return years >= needed
      ? claim("supported", `${subject} states ${years} years of experience.`, [stated])
      : claim("partial", `${subject} states ${years} years, fewer than the ${needed} asked for.`, [stated]);
  }
  return earliest
    ? claim("unclear", "Roles are listed, but the total experience is not stated.", [earliest.line])
    : null;
}

/** "A managed cluster" is not leadership. "Managed a team" is. */
const MANAGED_THING =
  /\bmanag(?:e|ed|ing)\b(?!.{0,30}\b(?:teams?|people|engineers?|developers?|interns?)\b)/gi;

const wantedBy = (requirement: Requirement) => [...new Set(words(requirement.label))];

/** The lines that share a word with the requirement, closest first. */
function relevant(
  requirement: Requirement,
  lines: SourceLine[],
  clean = (text: string) => text,
) {
  const wanted = wantedBy(requirement);
  return lines
    .map((line) => {
      const present = new Set(words(clean(line.text)));
      return { line, hits: wanted.filter((word) => present.has(word)) };
    })
    .filter(({ hits }) => hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length);
}

function mapTopic(
  requirement: Requirement,
  lines: SourceLine[],
  subject = "The documents",
): Claim | null {
  const wanted = wantedBy(requirement);
  const scored = relevant(requirement, lines);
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
    ? claim("supported", `${subject} describe ${requirement.label}.`, cited)
    : claim("partial", `${subject} cover part of this. Not mentioned: ${uncovered.join(", ")}.`, cited);
}

/** What one sentence of a note says about a requirement. */
export type Answer = "DENIED" | "VAGUE" | "CLEAR";
export const readAnswer = (sentence: string): Answer =>
  DENIED.test(sentence) ? "DENIED" : HEDGED.test(sentence) || VAGUE.test(sentence) ? "VAGUE" : "CLEAR";

/** The sentences of a note that are about a requirement: by topic, or as an answer to its question. */
export function sentencesAbout(
  requirement: Requirement,
  note: EvidenceMappingInput["notes"][number],
): { line: SourceLine; onTopic: boolean }[] {
  const lines = note.text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((text) => ({ sourceId: note.id, text: text.trim() }))
    .filter(({ text }) => text !== "");
  const onTopic = relevant(requirement, lines, (text) => text.replace(MANAGED_THING, "")).map(({ line }) => ({ line, onTopic: true }));
  if (onTopic.length > 0) return onTopic;
  return note.requirementId === requirement.id
    ? lines.map((line) => ({ line, onTopic: false }))
    : [];
}

/** Interview notes first, with resume lines where they add to the note or disagree with it. */
function mapNotes(
  requirement: Requirement,
  needed: string | undefined,
  notes: EvidenceMappingInput["notes"],
  documents: SourceLine[],
): Claim | null {
  const said = notes.flatMap((note) => sentencesAbout(requirement, note));
  const first = said[0];
  if (!first) return null;
  if (needed && said.some(({ line }) => YEARS.test(line.text))) {
    return mapYears(toNumber(needed), [...said.map(({ line }) => line), ...documents], "The candidate");
  }

  const clear = said.filter(({ line, onTopic }) => onTopic && readAnswer(line.text) === "CLEAR");
  const denied = said.find(({ line }) => readAnswer(line.text) === "DENIED");
  const inResume = relevant(requirement, documents)
    .map(({ line }) => line)
    .filter(({ text }) => !HEDGED.test(text));
  if (clear.length > 0 && !needed) {
    const cited = clear.slice(0, 2).map(({ line }) => line);
    const added = inResume.slice(0, 1);
    return mapTopic(
      requirement,
      [...cited, ...added],
      added.length > 0 ? "The interview and the resume" : "The interview notes",
    );
  }
  if (denied) {
    const other = needed ? undefined : inResume[0];
    return other
      ? claim(
          "unclear",
          "The resume and the interview do not agree on this.",
          [denied.line, other],
          `The resume mentions ${requirement.label}, but in the interview the candidate said otherwise.`,
        )
      : claim("unclear", "In the interview, the candidate said this was not part of their work.", [denied.line]);
  }
  return claim("unclear", "This came up in the interview, but the candidate's own part is not clear.", [first.line]);
}

/**
 * A rule-based stand-in for the Evidence Mapping agent. It compares words in the
 * actual documents with each requirement, so results depend on both. It does not
 * understand meaning, and says nothing about the quality of a live model.
 */
export function mockEvidenceMapping(input: EvidenceMappingInput): {
  suggestions: EvidenceSuggestion[];
} {
  const fromNotes = input.notes.length > 0;
  const lines = input.documents.flatMap(({ id, text }) =>
    readLines(text).map((line) => ({ sourceId: id, text: withoutBullet(line.text) })),
  );
  const suggestions = input.requirements.flatMap((requirement): EvidenceSuggestion[] => {
    const needed = YEARS.exec(`${requirement.label} ${requirement.description}`)?.[1];
    const found = fromNotes
      ? mapNotes(requirement, needed, input.notes, lines)
      : needed
        ? mapYears(toNumber(needed), lines)
        : mapTopic(requirement, lines);
    const current = input.currentEvidence.find((item) => item.requirementId === requirement.id);
    if (!found || (current?.state === found.state && current.summary === found.summary)) return [];
    return [{ requirementId: requirement.id, ...found, reason: fromNotes ? "Said in the interview" : "Found in the candidate's documents" }];
  });
  return { suggestions };
}
