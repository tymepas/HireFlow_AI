import type { EvidenceMappingInput, EvidenceSuggestion } from "../../agents/contracts.js";
import { excerpt } from "./bounds.js";
import { isSameMeaning, isSkillWord } from "./skills.js";
import { readStandings, readStatements, type Standing, type Statement } from "./statements.js";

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
  // The first one counts, so a note is not replaced by a resume with the same words.
  const unique = new Map<string, SourceLine>();
  for (const line of lines) {
    const key = line.text.toLowerCase();
    if (!unique.has(key)) unique.set(key, line);
  }
  const sources = [...unique.values()].map(({ sourceId, text }) => ({ sourceId, quote: text }));
  const conflict = sources.length > 1 ? conflictExplanation : null;
  return { state, summary, hasConflict: conflict !== null, conflictExplanation: conflict, sources };
}

/** The number of years a statement claims, unless it denies them. */
function statedYears(statement: Statement): { years: number; at: number } | null {
  const match = YEARS.exec(statement.text);
  return match && statement.standingAt(match.index) !== "DENIED"
    ? { years: toNumber(match[1] ?? ""), at: match.index }
    : null;
}

/** Requirements such as "five years of backend experience". */
function mapYears(needed: number, statements: SourceStatement[], subject = "The resume"): Claim | null {
  const cite = ({ sourceId, quoteAt }: SourceStatement, at: number) => ({ sourceId, text: quoteAt(at) });
  const [stated] = statements.flatMap((statement) => {
    const found = statedYears(statement);
    return found ? [{ ...cite(statement, found.at), years: found.years }] : [];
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

/** The words of a requirement, and which of them a passage has to be about. */
function topicOf({ label }: Requirement) {
  const wanted = [...new Set(wordsAt(label).map(({ word }) => word))];
  // "Operated a warehouse" says nothing about "Kubernetes operations", so a
  // requirement that names a tool needs a passage that names it too.
  const tools = wanted.filter(isSkillWord);
  const key = tools.length > 0 ? tools : wanted;
  return { wanted, key, has: (words: Set<string>) => key.some((word) => words.has(word)) };
}

function mapTopic(
  requirement: Requirement,
  passages: Passage[],
  subject = "The documents",
): Claim | null {
  const { label } = requirement;
  const { wanted, key, has } = topicOf(requirement);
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
          `${subject} do not agree on this.`,
          [clear[0], denied],
          `One passage mentions ${label}, but another says that the candidate has not done this.`,
        )
      : claim("unclear", `${subject} say that the candidate has not done this.`, [denied]);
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
    ? claim("supported", `${subject} describe ${label}.`, cited)
    : claim("partial", `${subject} cover part of this. Not shown: ${uncovered.join(", ")}.`, cited);
}

/** Said in an interview, where it is not a claim to have done something. */
const VAGUE = /\b(a bit|a little|briefly|somewhat|maybe|probably|watched|observed)\b/i;
/** "A managed cluster" is not leadership. "Managed a team" is. */
const MANAGED_THING =
  /\bmanag(?:e|ed|ing)\b(?!.{0,30}\b(?:teams?|people|engineers?|developers?|interns?)\b)/gi;

/**
 * The sentences of a note. They are read like the lines of a resume, so a denial
 * that starts on an earlier line still counts, but each is quoted on its own.
 */
function readNote({ id, text }: { id: string; text: string }): SourceStatement[] {
  return readStatements(text).flatMap((line) =>
    [...line.text.matchAll(/\S.*?(?:[.!?](?=\s|$)|$)/gs)].map(({ 0: sentence, index: start }) => {
      const standingAlone = readStandings(sentence);
      const isVague = VAGUE.test(sentence);
      return {
        sourceId: id,
        section: line.section,
        // Only for finding topics, and every position stays the same. Quotes keep all words.
        text: sentence.replace(MANAGED_THING, (word) => " ".repeat(word.length)),
        standingAt: (at) => {
          const standing = line.standingAt(start + at);
          return standing === "CLEAR" && isVague ? "LIMITED" : standing;
        },
        quoteAt: (at) =>
          line.standingAt(start + at) === standingAlone(at)
            ? excerpt(sentence, at)
            : line.quoteAt(start + at),
      };
    }),
  );
}

/** What one sentence of a note says about a requirement. */
export type Answer = "DENIED" | "VAGUE" | "CLEAR";
const ANSWERS: Record<Standing, Answer> = {
  CLEAR: "CLEAR",
  LIMITED: "VAGUE",
  LEARNING: "VAGUE",
  DENIED: "DENIED",
};
interface Said {
  passage: Passage;
  statement: SourceStatement;
  answer: Answer;
  onTopic: boolean;
}

/** An answer such as "No, never." names no topic, so the whole sentence counts. */
function readReply(statement: SourceStatement): Said {
  const positions = [...statement.text.matchAll(/\S+/g)].map(({ index }) => index);
  const find = (...wanted: Answer[]) =>
    positions.find((at) => wanted.includes(ANSWERS[statement.standingAt(at)]));
  const at = find("DENIED") ?? find("VAGUE") ?? 0;
  const none = new Set<string>();
  return {
    passage: { sourceId: statement.sourceId, text: statement.quoteAt(at), clear: none, hedged: none, denied: none },
    statement,
    answer: ANSWERS[statement.standingAt(at)],
    onTopic: false,
  };
}

/** The sentences of a note that are about a requirement: by topic, or as an answer to its question. */
export function sentencesAbout(
  requirement: Requirement,
  note: EvidenceMappingInput["notes"][number],
): Said[] {
  const { wanted, key, has } = topicOf(requirement);
  const statements = readNote(note);
  const size = ({ clear, hedged, denied }: Passage) => new Set([...clear, ...hedged, ...denied]).size;
  const onTopic = statements
    .flatMap((statement) =>
      findPassages(wanted, [statement]).map((passage) => ({ statement, passage })),
    )
    .filter(({ passage }) => has(passage.clear) || has(passage.hedged) || has(passage.denied))
    .sort((a, b) => size(b.passage) - size(a.passage))
    .map(({ statement, passage }): Said => {
      const undisputed = key.some((word) => passage.clear.has(word) && !passage.denied.has(word));
      const answer = undisputed ? "CLEAR" : has(passage.denied) ? "DENIED" : "VAGUE";
      return { statement, passage, answer, onTopic: true };
    });
  if (onTopic.length > 0) return onTopic;
  return note.requirementId === requirement.id ? statements.map(readReply) : [];
}

/** Interview notes first, with a resume passage where it adds to the note or disagrees with it. */
function mapNotes(
  requirement: Requirement,
  needed: string | undefined,
  notes: EvidenceMappingInput["notes"],
  documents: SourceStatement[],
): Claim | null {
  const said = notes.flatMap((note) => sentencesAbout(requirement, note));
  const [first] = said;
  if (!first) return null;
  if (needed && said.some(({ statement }) => statedYears(statement))) {
    const statements = said.map(({ statement }) => statement);
    return mapYears(toNumber(needed), [...statements, ...documents], "The candidate");
  }

  const { wanted, has } = topicOf(requirement);
  const resume = findPassages(wanted, documents);
  const [inResume] = resume
    .filter(({ clear }) => has(clear))
    .sort((a, b) => b.clear.size - a.clear.size);
  const passagesThat = (answer: Answer) =>
    said.filter((item) => item.onTopic && item.answer === answer).map(({ passage }) => passage);
  const claimed = passagesThat("CLEAR").slice(0, 2);
  if (claimed.length > 0 && !needed) {
    const other = resume.find(({ denied }) => has(denied)) ?? inResume;
    return mapTopic(
      requirement,
      [...claimed, ...passagesThat("DENIED").slice(0, 1), ...(other ? [other] : [])],
      other ? "The interview and the resume" : "The interview notes",
    );
  }
  const denied = said.find(({ answer }) => answer === "DENIED")?.passage;
  if (denied) {
    return inResume && !needed
      ? claim(
          "unclear",
          "The resume and the interview do not agree on this.",
          [denied, inResume],
          `The resume mentions ${requirement.label}, but in the interview the candidate said otherwise.`,
        )
      : claim("unclear", "In the interview, the candidate said this was not part of their work.", [denied]);
  }
  return claim("unclear", "This came up in the interview, but the candidate's own part is not clear.", [first.passage]);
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
  const fromNotes = input.notes.length > 0;
  const documents = input.documents.flatMap(({ id, text }) =>
    readStatements(text).map((statement) => ({ ...statement, sourceId: id })),
  );
  const suggestions = input.requirements.flatMap((requirement): EvidenceSuggestion[] => {
    const needed = YEARS.exec(`${requirement.label} ${requirement.description}`)?.[1];
    const found = fromNotes
      ? mapNotes(requirement, needed, input.notes, documents)
      : needed
        ? mapYears(toNumber(needed), documents)
        : mapTopic(requirement, findPassages(topicOf(requirement).wanted, documents));
    const current = input.currentEvidence.find((item) => item.requirementId === requirement.id);
    if (!found || (current?.state === found.state && current.summary === found.summary)) return [];
    return [{ requirementId: requirement.id, ...found, reason: fromNotes ? "Said in the interview" : "Found in the candidate's documents" }];
  });
  return { suggestions };
}
