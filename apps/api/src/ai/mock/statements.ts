import { excerpt, MAX_QUOTE, prefix } from "./bounds.js";
import { readLines, withoutBullet, type Line } from "./text.js";

/**
 * What a sentence says about something it mentions:
 * CLEAR: nothing speaks against real experience.
 * LIMITED: helped with it, or knows it a little.
 * LEARNING: is learning it or would like to.
 * DENIED: has not used it.
 */
export type Standing = "CLEAR" | "LIMITED" | "LEARNING" | "DENIED";
const WEIGHT: Record<Standing, number> = { CLEAR: 0, LIMITED: 1, LEARNING: 2, DENIED: 3 };

/** Phrases that contain a cue but mean something else. */
const NOT_A_CUE =
  /\bnot (?:only|just|merely)\b|\bnever (?:missed|failed|lost|breached|dropped|exceeded)\b|\bno(?:t)? (?:less|fewer) than\b|\bno\. ?\d+|\bno-code\b|\b(?:no|zero|without)(?: any| a)?[ -](?:\w+ )?(?:downtime|outages?|incidents?|interruptions?|data loss|errors?|regressions?|supervision)\b|\b(?:machine|deep|reinforcement|supervised|unsupervised|transfer|federated|e|online)[ -]learning\b|\blearning (?:platforms?|management|systems?|models?)\b|\bscikit-learn\b|\bvisual basic\b/gi;

const CUES: [Exclude<Standing, "CLEAR">, string][] = [
  [
    "DENIED",
    [
      String.raw`(?:is|are|was|were|do|does|did|have|has|had|could|would|ca|wo)n['\u2019]t`,
      String.raw`(?:is|are|was|were) not`,
      // Nothing, in numbers. Not the zero in "10 years", "5.0 years" or "0.5 years".
      String.raw`(?:(?<![\d.,])0(?:\.0+)?\+?|zero) ?(?:years?|yrs?|months?)`,
      String.raw`(?:(?<![\d.,])0|zero)(?= (?:\S+ ){0,3}(?:experience|exposure|knowledge))`,
      // As the whole answer: "Kubernetes: 0", "Kubernetes (NA)", "Kubernetes: 0/5".
      String.raw`(?<=[:(]\s?)(?:0(?:\/\d+)?|na)(?=\s*(?:$|[,;)|]))`,
      String.raw`n\/a|n\.a|not applicable`,
      "no longer|no|not|none|nil|unfamiliar|yet to|never|neither|nor|without|cannot",
      "lack(?:s|ed|ing)?|except(?: for)?|excluding|other than|instead of|rather than",
    ].join("|"),
  ],
  [
    "LEARNING",
    String.raw`(?:(?:self-)?learn(?:ing)?|studying|interest(?:ed)? in|curious about|eager to|keen to|aspir(?:e|es|ing) to|hop(?:e|es|ing) to|plan(?:s|ning)? to|wants? to|would like to|willing to|looking to|new to|looking for|seeking|goals? (?:is|are)|become|theoretical|read(?:ing)? about|(?:completed|took|taking|attended|attending|enrolled)\b[^,;.]{0,60}\b(?:courses?|bootcamp|tutorials?|workshops?|training|talks?|webinars?|meetups?|conferences?))`,
  ],
  [
    "LIMITED",
    String.raw`(?:help(?:ed|ing)|assist(?:ed|ing)|familiar(?:ity)?|exposure|exposed to|(?:is|are|was|were) limited|(?:(?:is|are|was|were) )?(?:limited (?:to|experience|exposure|knowledge|use|understanding)|minimal (?:experience|exposure|knowledge|use)|basics?|beginner|elementary|introductory)|novice|hardly|barely|some|little|shadowed|dabbled|aware(?:ness)? of|rusty)`,
  ],
];
const CUE = new RegExp(CUES.map(([name, pattern]) => `(?<${name}>\\b(?:${pattern})\\b)`).join("|"), "gi");

/** Words that do not say what a cue is about, as in "never used it in production". */
const FILLER = new Set(
  `a about actual actually all among an any anything area are at background be been before building built by
  commercial commercially currently deploy deployed deploying deployment designed developed developing did direct directly do
  done ever experience expertise exposure familiar familiarity far for formal from had hands-on have i in is it
  knowledge led level list managed managing me much my myself of on only operated operating part personally practical
  previous prior production professional professionally ran real really role run running skill skills so something
  still strength that the them these this those to touched tried understanding usage use used using very was we were
  with work worked working written wrote yet`.split(/\s+/),
);
const hasSubject = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu) ?? []).some(
    (word) => !FILLER.has(word.replace(/[.-]+$/, "")),
  );

const STRONG =
  /\b(?:strong|expert|advanced|proficient|skilled|experienced|extensive|deep|solid|fluent|daily|\d+\+? years?)\b/i;
const DID =
  /\b(?:built|designed|developed|led|ran|operated|used|using|wrote|created|maintained|managed|deployed|migrated|implemented|delivered|introduced|automated|owned|worked|mentored)\b/i;

/** Nothing carries over these: a new sentence, or a contrast such as "but". */
const HARD_BREAK = /[.!?](?=\s|$)|[;|\u2022]|\b(?:but|however|although|though|whereas|while)\b/gi;
const SOFT_BREAK = /[,:()]|\s[-\u2013\u2014]\s|\s&\s|\b(?:and|or|plus)\b/gi;

interface Part {
  start: number;
  end: number;
  /** What separates this part from the one before it. "" means a cue starts here. */
  before: string;
  cue: Exclude<Standing, "CLEAR"> | null;
  /** The cue describes what comes before it: "Kubernetes was not ...". */
  looksBack: boolean;
  /** It mentions something the cue could be about. */
  hasSubject: boolean;
  /** It makes a claim of its own, so an earlier cue does not reach it. */
  isStrong: boolean;
  isDeed: boolean;
  standing: Standing;
}

function split(text: string, from: number, to: number): Part[] {
  const clause = text.slice(from, to);
  const cuts: { at: number; next: number; before: string; cue: Part["cue"]; cueText: string }[] = [
    { at: 0, next: 0, before: "", cue: null, cueText: "" },
  ];
  const cues = [...clause.matchAll(CUE)];
  for (const match of clause.matchAll(SOFT_BREAK)) {
    // "completed a course in Go and Rust" is one cue, not two parts.
    if (cues.some((cue) => match.index > cue.index && match.index < cue.index + cue[0].length)) continue;
    cuts.push({ at: match.index, next: match.index + match[0].length, before: match[0].trim(), cue: null, cueText: "" });
  }
  for (const match of cues) {
    const cue = (Object.keys(match.groups ?? {}) as Part["cue"][]).find((name) => match.groups?.[name ?? ""]) ?? null;
    cuts.push({ at: match.index, next: match.index, before: "", cue, cueText: match[0] });
  }
  cuts.sort((a, b) => a.at - b.at || a.next - b.next);
  return cuts.map((cut, index): Part => {
    const start = from + cut.next;
    const end = from + (cuts[index + 1]?.at ?? clause.length);
    const words = text.slice(start + cut.cueText.length, end);
    return {
      start,
      end,
      before: cut.before,
      cue: cut.cue,
      looksBack: /^(?:is|are|was|were)(?:\b|n)/i.test(cut.cueText),
      hasSubject: hasSubject(words),
      isStrong: STRONG.test(words),
      isDeed: DID.test(words),
      standing: "CLEAR",
    };
  });
}

/**
 * Decides what a line says at each position. A cue covers what follows it, up to a
 * new sentence, a contrast or a fresh positive claim. When nothing it could be
 * about follows, as in "Kubernetes: none", it covers what came before.
 */
export function readStandings(line: string): (at: number) => Standing {
  // Blanked out, so that every position stays the same.
  const text = line.replace(NOT_A_CUE, (phrase) => " ".repeat(phrase.length));
  const parts: Part[] = [];
  const raise = (part: Part, standing: Standing) => {
    if (WEIGHT[standing] > WEIGHT[part.standing]) part.standing = standing;
  };
  /** Covers the parts before `index`, back to the last separate claim. */
  const coverBack = (index: number, standing: Standing, onlyOne: boolean) => {
    for (let i = index - 1; i >= 0; i -= 1) {
      const part = parts[i];
      if (!part) return;
      // A cue can name its own subject: "completed a Go course".
      if (!part.hasSubject && !part.cue) continue;
      if (i < index - 1 && (part.isStrong || part.cue)) return;
      raise(part, standing);
      if (onlyOne || [":", ")"].includes(part.before) || /^[-\u2013\u2014]$/.test(part.before)) return;
    }
  };

  let from = 0;
  for (const hard of [...text.matchAll(HARD_BREAK), { 0: "", index: text.length }]) {
    const first = parts.length;
    parts.push(...split(text, from, hard.index));
    from = hard.index + hard[0].length;

    let scope: Standing = "CLEAR";
    /** The cue in force already has something it is about. */
    let used = false;
    let subjectSeen = false;
    let separator = "";
    const lastSubject = parts.findLastIndex((part) => part.hasSubject);
    let outside: [Standing, boolean] = ["CLEAR", false];
    for (let i = first; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      if (part.before !== "") separator = part.before;
      if (part.before === "(") outside = [scope, used];
      if (part.before === ")") [scope, used] = outside;

      if (part.cue) {
        if (subjectSeen && (part.looksBack || !part.hasSubject) && !(scope !== "CLEAR" && !used)) {
          coverBack(i, part.cue, separator === "(");
          raise(part, part.cue);
          [scope, used] = ["CLEAR", false];
          continue;
        }
        if (!subjectSeen && !part.hasSubject && i >= lastSubject) {
          // "My team ran Kubernetes, but I never did."
          coverBack(first, part.cue, false);
        }
        // "no experience learning X" is still a denial. "No X, basic Y" is not.
        if (used || WEIGHT[part.cue] > WEIGHT[scope]) [scope, used] = [part.cue, false];
      } else if (scope !== "CLEAR" && (part.isStrong || (used && part.isDeed))) {
        [scope, used] = ["CLEAR", false];
      }
      raise(part, scope);
      if (part.hasSubject) used = subjectSeen = true;
    }
  }
  return (at) => parts.findLast((part) => part.start <= at)?.standing ?? "CLEAR";
}

export interface Statement {
  text: string;
  section: string;
  /** What the line says about the word at this position. */
  standingAt: (at: number) => Standing;
  /** The document's own words around this position, short enough to cite. */
  quoteAt: (at: number) => string;
}

/** Words in the title of a list that do not say what the list is about. */
const LIST_WORDS =
  /\b(?:areas?|below|d|following|frameworks?|items?|languages?|ll|m|platforms?|re|s|software|stack|systems|t|technolog(?:y|ies)|things?|tools?|topics?|ve|where|which)\b/gi;

/**
 * What the title of a list says about the items below it, as in "No experience with:"
 * or "Skills I do not have:". Only a title without a subject of its own counts, so
 * "Built with no outside help:" says nothing about the items.
 */
function readListTitle(text: string): Standing {
  if (!text.endsWith(":")) return "CLEAR";
  const title = text.replace(NOT_A_CUE, " ");
  const [cue] = title.matchAll(CUE);
  const subject = title.replace(CUE, " ").replace(LIST_WORDS, " ");
  if (!cue || hasSubject(subject)) return "CLEAR";
  return CUES.find(([name]) => cue.groups?.[name])?.[0] ?? "CLEAR";
}

/** A line that makes its own claim is not an item of a list of things not done. */
const OWN_CLAIM = new RegExp(`^${DID.source}|\\b(?!0)\\d+(?:\\.\\d+)?\\+? years?\\b`, "i");
const MAX_ITEM = 80;

interface ListTitle {
  standing: Standing;
  /** Everything from the title to this item, word for word. */
  quote: string;
}

/** For each line, the title of the list it is in, when that title limits or denies. */
function findListTitles(lines: Line[]): (ListTitle | undefined)[] {
  let title: (ListTitle & { section: string; isBulleted: boolean | null }) | undefined;
  return lines.map((line) => {
    const standing = readListTitle(line.text);
    const isBulleted = withoutBullet(line.text) !== line.text;
    // Word keeps no bullets, so there a short line without a full stop is an item.
    const isItem =
      title !== undefined &&
      title.section === line.section &&
      (title.isBulleted ?? isBulleted) === isBulleted &&
      (isBulleted || (line.text.length <= MAX_ITEM && !line.text.endsWith("."))) &&
      !line.text.endsWith(":") &&
      !OWN_CLAIM.test(withoutBullet(line.text));
    if (!title || !isItem) {
      title =
        standing === "CLEAR"
          ? undefined
          : { standing, quote: line.text, section: line.section, isBulleted: null };
      return undefined;
    }
    title = { ...title, isBulleted, quote: `${title.quote} ${line.text}` };
    return { standing: title.standing, quote: title.quote };
  });
}

const LAST_WORD_IS_OPEN =
  /(?:,|\b(?:(?<!\/)a|an|and|any|experience|for|in|knowledge|no|not|of|on|or|professional|production|the|to|used|using|with|without))$/i;
const ENDS_IN_CONNECTOR = /(?:,|\b(?:a|an|and|any|for|in|of|on|or|the|to|using|with))$/i;
/** Cues that need something after them, unlike "no" or "not used". */
const ENDS_IN_OPEN_CUE = /\b(?:without|except(?: for)?|excluding|other than|instead of|rather than)$/i;
/**
 * A label with its whole answer, such as "Docker: No" or "Docker: Not used". It is
 * complete, whatever its last word is, so the next line is a new entry.
 */
function isAnswered(text: string): boolean {
  const [, label = "", answer = ""] = /^(.+?)(?::|\s[-\u2013\u2014])\s+([^:]+)$/.exec(text) ?? [];
  const rest = text.slice(text.length - answer.length).replace(NOT_A_CUE, " ");
  const other = rest.replace(CUE, " ");
  return (
    hasSubject(label) &&
    other !== rest &&
    !hasSubject(other) &&
    !ENDS_IN_CONNECTOR.test(other.trim()) &&
    !ENDS_IN_OPEN_CUE.test(rest)
  );
}
/** A PDF breaks a sentence at the page edge. The cue may be on the other line. */
const continues = (text: string) =>
  !/[.!?:;]$/.test(text) &&
  (text.length >= 60 || LAST_WORD_IS_OPEN.test(text)) &&
  !isAnswered(withoutBullet(text));

/** A whole page can be one line. Reading it in pieces keeps the work small. */
const MAX_LINE = 2_000;
function inPieces(line: Line): Line[] {
  const pieces: Line[] = [];
  let rest = line.text;
  while (rest.length > MAX_LINE) {
    const sentence = rest.lastIndexOf(". ", MAX_LINE - 1);
    const piece = sentence > 0 ? rest.slice(0, sentence + 1) : prefix(rest, MAX_LINE);
    pieces.push({ ...line, text: piece });
    rest = rest.slice(piece.length).trim();
  }
  return [...pieces, { ...line, text: rest }];
}

/** The lines of a document, each with what it says about its contents. */
export function readStatements(text: string): Statement[] {
  const lines = readLines(text).flatMap(inPieces);
  const titles = findListTitles(lines);
  return lines.map((line, index) => {
    const own = withoutBullet(line.text);
    const isBullet = own !== line.text;
    const previous = lines[index - 1];
    const next = lines[index + 1];
    const before =
      previous && !isBullet && previous.section === line.section && continues(previous.text)
        ? `${withoutBullet(previous.text)} `
        : "";
    const after =
      next && next.section === line.section && continues(own) && withoutBullet(next.text) === next.text
        ? ` ${next.text}`
        : "";
    const whole = before + own + after;
    // Only when somebody asks: most lines of a resume are never looked at closely.
    let standings: ((at: number) => Standing) | undefined;
    const ownStandingAt = (at: number) => (standings ??= readStandings(whole))(at + before.length);
    const title = titles[index];
    const standingAt = (at: number) => {
      const standing = ownStandingAt(at);
      return title && WEIGHT[title.standing] > WEIGHT[standing] ? title.standing : standing;
    };
    return {
      text: own,
      section: line.section,
      standingAt,
      // "experience with Kubernetes" alone would hide the "no" on the line above.
      // So would "Kubernetes" alone, in a list with the title "No experience with:".
      quoteAt: (at) => {
        const ownStanding = ownStandingAt(at);
        if (title && standingAt(at) !== ownStanding && title.quote.length <= MAX_QUOTE) return title.quote;
        return ownStanding === "CLEAR" ? excerpt(own, at) : excerpt(whole, at + before.length);
      },
    };
  });
}
