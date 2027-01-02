import type { JobRequirement, RequirementCategory } from "@hireflow/shared";
import { BULLET, MAX_HEADING, sectionOf, type Section } from "../../documents/job-sections.js";
import { KNOWN_SKILLS } from "../../queries/vocabulary.js";
import { clausesOf, exclusionsOf } from "../../services/requirement-cues.js";
import { clip, MAX_QUOTE, prefix } from "./bounds.js";
import { findSkill } from "./skills.js";

type Draft = Pick<
  JobRequirement,
  "label" | "description" | "category" | "importance" | "sourceExcerpt"
>;

/** The output schema's own limit. */
const MAX_REQUIREMENTS = 40;
const MAX_LABEL = 100;

/** Words that ask for something, outside a list of requirements. */
const ASKS =
  /\b(?:must|requires?|required|should (?:have|be)|needs? to|looking for|experience (?:with|in|of)|experienced (?:in|with)|knowledge of|proficien(?:t|cy)|familiar(?:ity)?|\d+\+? years?|degree in|bachelor|certified|certifications?|ability to|nice to have|preferred|an? (?:plus|bonus|advantage))\b/i;
const NOT_NEEDED =
  /\b(?:no|not|isn['\u2019]t|aren['\u2019]t|without)\b.{0,60}\b(?:required|necessary|needed|mandatory|expected)\b/i;
const OPTIONAL =
  /\b(?:nice to have|good to have|preferred|preferably|ideally|desirable|optional|an? (?:plus|bonus|advantage))\b/i;
/** Prose about the company or the application, in the middle of a list. */
const ABOUT_COMPANY = /^(?:we|our|this|please|apply|join|send|to apply)\b/i;

const LEAD_IN =
  /^(?:(?:you (?:must |should |will )?(?:have|are|be)|candidates? (?:must|should) have|must have|should have|an?|strong|solid|good|excellent|proven|deep|hands-on|demonstrated|extensive|practical|working|prior|previous|experience(?: (?:with|in|of|using))?|experienced (?:in|with)|knowledge of|proficien(?:t|cy) (?:in|with)|familiar(?:ity)? with|understanding of|expertise in|ability to)\s+)+/i;
const TRAILING_CUE =
  /[\s,(\u2013-]*\b(?:(?:is|are|would be) )?(?:an? )?(?:strong |big )?(?:plus|bonus|advantage|preferred|required|nice to have|good to have|desirable|essential|mandatory|optional)\)?$/i;

const namesSkill = (text: string) => {
  const statement = {
    text,
    section: "skills",
    standingAt: () => "CLEAR" as const,
    quoteAt: () => text,
  };
  return KNOWN_SKILLS.some((name) => findSkill(name, statement).length > 0);
};

/** The requirement without the words around it: "Strong React skills." is "React skills". */
function shorten(text: string): string {
  const whole = text.replace(/[\s.;,:!]+$/, "");
  const core = whole.replace(TRAILING_CUE, "").replace(LEAD_IN, "").trim();
  return core.length > 1 ? core : whole;
}
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * "React, Node.js and AWS" holds three requirements. Alternatives ("React or Vue") and
 * sentences stay whole, because their parts would not mean the same on their own.
 */
function splitList(text: string): string[] {
  const core = shorten(text);
  if (/[()]|\b(?:or|years?)\b/i.test(core) || !namesSkill(core)) return [core];
  const parts = core.split(/\s*[,;]\s*(?:and\s+)?|\s+(?:and|&)\s+/i).filter((part) => part !== "");
  return parts.every((part) => part.split(/\s+/).length <= 3) ? parts : [core];
}

function categoryOf(text: string, section: Section): RequirementCategory {
  if (/\b(?:degree(?! of)|bachelor|master['\u2019]s|ph\.?d|b\.?sc|m\.?sc|b\.?tech|m\.?tech|mba|diploma)\b/i.test(text)) {
    return "EDUCATION";
  }
  if (/\b(?:certified|certifications?|certificate|licen[cs]ed?)\b/i.test(text)) return "CERTIFICATION";
  if (/\byears?\b/i.test(text)) return "EXPERIENCE";
  if (section === "RESPONSIBILITY") return "RESPONSIBILITY";
  if (namesSkill(text)) return "SKILL";
  if (/\b(?:experienced?|background|track record)\b/i.test(text)) return "EXPERIENCE";
  if (/\b(?:skills?|knowledge|proficien(?:t|cy)|familiar(?:ity)?|understanding|ability|fluent)\b/i.test(text)) {
    return "SKILL";
  }
  return "OTHER";
}

interface Item {
  text: string;
  /** The words of the description to cite. Longer than `text` when they include its label. */
  quote: string;
  section: Section;
  isBullet: boolean;
  /** Set for a part of a sentence whose other parts matter more, or less, than this one. */
  importance?: JobRequirement["importance"];
}

function readItems(description: string): Item[] {
  const items: Item[] = [];
  let section: Section = "OTHER";
  /** The line before, when the next one may continue it. */
  let open: Item | null = null;
  for (const raw of description.split(/[\n\f]/)) {
    const line = raw.trim();
    if (line === "") {
      open = null;
      continue;
    }
    const text = line.replace(BULLET, "");
    const isBullet = text !== line;
    // "## Required", "**Required**" and "Required:" are the same heading.
    const heading = line.replace(/^[#*_\s]+|[*_:\s]+$/g, "");
    const named = isBullet ? undefined : sectionOf(heading);
    const isOtherHeading = !isBullet && line.length <= MAX_HEADING && /^#|^\*\*.+\*\*:?$|:$/.test(line);
    if (named || isOtherHeading) {
      section = named ?? "OTHER";
      open = null;
      continue;
    }
    if (open && !isBullet && open.text.length >= 40 && /^\p{Ll}/u.test(line) && !/[.:;!?]$/.test(open.text)) {
      open.text += ` ${line}`;
      open.quote += ` ${line}`;
      continue;
    }
    // "Nice to have: Docker" holds a heading and its text on one line.
    const [, label = "", rest] = /^([^:]{3,40}):\s+(.+)$/.exec(text) ?? [];
    const own = sectionOf(label.replace(/[*_]/g, "").trim());
    // "Location: Pune" says nothing about the lines below it.
    if (own && own !== "IGNORED" && !isBullet) section = own;
    open = { text: own && rest ? rest : text, quote: text, section: own ?? section, isBullet };
    items.push(open);
  }
  return items;
}

/** A paragraph can hold several requirements, each in its own sentence. */
const inSentences = (item: Item): Item[] =>
  item.isBullet || item.text !== item.quote
    ? [item]
    : item.text.split(/(?<=[.!?])\s+(?=\p{Lu})/u).map((text) => ({ ...item, text, quote: text }));

/**
 * "Python is required, but Java is not" holds statements that must not share their "not". A
 * sentence in which everything matters alike stays whole.
 */
function inClauses(item: Item): Item[] {
  const clauses = clausesOf(item.text);
  if (new Set(clauses.map(({ cue }) => cue)).size < 2) return asksForSomething(item) ? [item] : [];
  return clauses.flatMap(({ start, end, cue }): Item[] => {
    // "Java is not, but Docker is" leaves "Docker is".
    const text = item.text.slice(start, end).trim().replace(/\s+(?:is|are)[.!]?$/i, "");
    const part: Item = { ...item, text, importance: cue === "PREFERRED" ? "PREFERRED" : "REQUIRED" };
    if (item.section === "IGNORED" || cue === "NEGATED") return [];
    if (exclusionsOf(text).some((excluded) => excluded.start === 0)) return [];
    return cue !== null || asksForSomething(part) || namesSkill(text) ? [part] : [];
  });
}

function asksForSomething({ text, section, isBullet }: Item): boolean {
  if (section === "IGNORED" || text.length < 2 || NOT_NEEDED.test(text)) return false;
  if (ASKS.test(text)) return true;
  if (section === "OTHER") return isBullet && namesSkill(text);
  return isBullet || !ABOUT_COMPANY.test(text);
}

/**
 * Finds requirements with word rules, for English descriptions. Each one comes from a line
 * under a heading such as "Required", or from a sentence that asks for something, and
 * quotes it. A description that does neither has no requirements.
 */
export function mockJdAnalyzer({ description }: { description: string }): { requirements: Draft[] } {
  const requirements = readItems(description)
    .flatMap(inSentences)
    .flatMap(inClauses)
    .flatMap(({ text, quote, section, importance = OPTIONAL.test(text) ? "PREFERRED" : "REQUIRED" }) =>
      splitList(prefix(text, MAX_QUOTE)).map((part): Draft => ({
        label: capitalize(clip(part, MAX_LABEL)),
        description: clip(text, MAX_QUOTE),
        category: categoryOf(text, section),
        importance: section === "PREFERRED" ? "PREFERRED" : importance,
        sourceExcerpt: prefix(quote, MAX_QUOTE),
      })),
    );
  return { requirements: requirements.slice(0, MAX_REQUIREMENTS) };
}
