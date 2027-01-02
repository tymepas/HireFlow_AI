import { sentencesOf, type Span } from "../documents/job-statement.js";
import { isScaffolding } from "../queries/vocabulary.js";

/**
 * What a job description says about how much something matters. NEGATED: it is not asked
 * for. Word lists like these are never complete. They cover English, and the usual phrases
 * in German, French, Spanish, Portuguese, Italian, Dutch, Hindi, Chinese and Japanese. Of
 * the rules in `exclusionsOf` and for word order, only the English ones exist.
 */
export type Cue = "REQUIRED" | "PREFERRED" | "NEGATED";

/** `\b` knows only ASCII letters, so it would end a word at "é". */
const words = (...patterns: string[]) =>
  new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${patterns.join("|")})(?![\p{L}\p{M}\p{N}])`, "giu");

const NEED =
  "required|requirements?|requisite|prerequisites?|necessary|needed|mandatory|essential|expected|compulsory|obligatory|must(?:[- ]haves?)?";
/** Words that begin another statement, which a "no" or "not" before them does not reach. */
const TURN = "(?:but|however|although|though|whereas|while|yet)";
const FEW = String.raw`(?:(?!(?:${TURN}|and)\s)[\p{L}\p{N}'-]+\s+){0,3}?`;

/** "No degree required": everything in between is not asked for. */
const NOTHING_NEEDED = [
  words(
    String.raw`(?:no|neither|none of)(?!-)\s(?:(?!\s${TURN}\s)[^;:.!?]){1,120}?\b(?:${NEED})`,
    String.raw`keine?[rsnm]?\s[^;:.!?]{1,120}?(?:erforderlich|notwendig|nötig|vorausgesetzt|benötigt|gebraucht|verlangt)`,
    String.raw`aucune?\s[^;:.!?]{1,120}?(?:requise?s?|nécessaires?|exigée?s?)`,
    String.raw`geen\s[^;:.!?]{1,120}?(?:vereist|nodig)`,
  ),
];
const NOT_NEEDED = [
  words(
    String.raw`(?:(?:not|never|isnt|arent|wont|dont|doesnt)(?!-|\s+(?:only|just|merely|limited|optional))|[\p{L}]+n't)\s+${FEW}(?:${NEED})`,
    // "Won't" is no form of "will" + "n't". The apostrophe is often left out.
    String.raw`(?:(?:do|does|did|will|would|should|need)(?:\s+not|n'?t)|won'?t|never|no longer)\s+(?:(?:(?!only|merely|simply|solely)\p{L}+ly|ever|even)\s+)?(?:be\s+)?(?:need(?:s|ing)?|require|expect|us(?:e|ing)|involve|include|want|have to|ask(?:ed|ing)? for|look(?:ing)? for)`,
    String.raw`no (?:need|requirement)|need not|needn't|unnecessary|not (?:looking for|seeking)`,
    String.raw`nicht (?:\p{L}+ )?(?:erforderlich|notwendig|nötig|vorausgesetzt|zwingend|benötigt|gebraucht|verlangt)`,
    String.raw`(?:pas|non) (?:\p{L}+ )?(?:requise?s?|nécessaires?|obligatoires?|exigée?s?)`,
    String.raw`no (?:se )?(?:es |son )?(?:requieren?|necesitan?|necesari[oa]s?|obligatori[oa]s?|imprescindibles?|requerid[oa]s?|exigen?)`,
    String.raw`não (?:é |são )?(?:necessári[oa]s?|obrigatóri[oa]s?|exigid[oa]s?|requerid[oa]s?)`,
    String.raw`non (?:è |sono )?(?:richiest[oaie]|necessari[oae]?|obbligatori[oae]?)`,
    String.raw`niet (?:\p{L}+ )?(?:vereist|nodig|noodzakelijk|verplicht)`,
  ),
  // "Python is required, but Docker is not." "Docker is not, but Python is required."
  /(?<![\p{L}])(?:(?:is|are)\s+not|isn't|aren't)(?=[\s.!]*$|\s*[,;]|\s+but\s)/giu,
  // "Python required, Docker not"
  /(?<=[,;]\s*[^\s,;]+(?:\s+[^\s,;]+)?\s+)(?<!\bor\s+)not(?=[\s.!]*$)/giu,
  /(?:आवश्यक|ज़रूरी|जरूरी|अनिवार्य|आवश्यकता) नहीं/gu,
  /不需要|不要求|[无無]需|非必[须須]|不要(?![\p{Script=Han}])|必須ではな|必要ではな|必要ありません|必要ない|不問/gu,
];
const OPTIONAL = [
  words(
    "nice[- ]to[- ]haves?|(?:good|great)[- ]to[- ]haves?",
    "prefer(?:s|ably|able|ence)?|preferred(?! (?:vendors?|suppliers?|partners?))",
    "ideally|desirable|desired(?! (?:outcomes?|results?|states?))|optional(?:ly)?|advantageous",
    "(?:an? )?(?:(?:big|huge|strong|definite|added|real) )?(?:plus|advantage)(?= *(?:$|[.,;:!)]|if|for|but|though))",
    "an? (?:(?:big|huge|strong|definite|added|real) )?(?:plus|advantage|bonus|asset)(?! (?:schemes?|plans?|programs?|programmes?|pay|payments?|structures?|management|class(?:es)?))",
    "pluses|bonus(?: points| if|(?= *[:)]))",
    "would be (?:nice|great|good|helpful|beneficial|welcome|useful|ideal)|(?:is|are) (?:helpful|beneficial|welcome)",
    "von vorteil|wünschenswert|idealerweise|gerne gesehen|bevorzugt",
    "souhait(?:ée?s?|ables?)|un (?:plus|atout|diferencial)|appréciée?s?|idéalement|facultati(?:f|ve)s?|de préférence",
    "deseables?|se valorar?[áa]?n?|preferible(?:mente)?|preferentemente|idealmente|opcional(?:es)?",
    "desejáve(?:l|is)|diferencial|preferencialmente|gradit[oaie]|preferibil(?:e|mente)",
    "een pr[eé]|pluspunt|gewenst|bij voorkeur|wenselijk",
  ),
  /वांछनीय|वैकल्पिक/gu,
  /[优優]先|加分|歓迎|尚可|あれば尚/gu,
];
const NEEDED = [
  words(
    "must(?:[- ]haves?)?|required|requires?|mandatory|essential|compulsory|obligatory|necessary|needed|prerequisites?",
    "erforderlich|zwingend|vorausgesetzt|benötigt|requise?s?|obligatoires?|exigée?s?",
    "requerid[oa]s?|obligatori[oa]s?|imprescindibles?|obrigatóri[oa]s?|richiest[oaie]|obbligatori[oa]|vereist|verplicht",
  ),
  /आवश्यक|अनिवार्य/gu,
  /必[須须]/gu,
];

/**
 * What "no", "not" and "instead of" are about, up to the next comma or conjunction. A dot
 * can be part of a name, as in "Node.js".
 */
const thing = (stops: string, length = 80) =>
  String.raw`(?:(?!\s+(?:(?:and|but|if|because|just|only|is|are|${stops})(?![\p{L}])|[-\u2013\u2014]\s))(?:[^,;:.!?()]|\.(?=[\p{L}\p{N}]))){1,${length}}`;
/** With "or", a list is excluded as a whole: "no PHP, Perl or Ruby". */
const THINGS = String.raw`${thing("when")}(?:(?:,${thing("when", 40)}){0,8}?,?\s+n?or\s${thing("when", 40)})?`;
const EXCLUDING = [
  // Only where a part begins, because "no" and "not" inside one seldom exclude a skill.
  new RegExp(
    String.raw`(?=n(?:ot?|either)\s)(?<=^\s*|[,;:.!?(]\s*|\s[-\u2013\u2014]\s+|(?<![\p{L}\p{N}])(?:but|and|yet|or)\s+)` +
      String.raw`(?:neither|no(?!\s+(?:less|fewer|more|later|earlier|other|matter|doubt|stranger|problem|issues?|fear|one|only)(?![\p{L}]))|` +
      String.raw`not(?!\s+(?:only|just|merely|simply|solely|exclusively|limited|optional|least|last|to|afraid|scared|shy|averse|intimidated|until|sure)(?![\p{L}])))\s${THINGS}`,
    "giu",
  ),
  new RegExp(
    String.raw`(?<![\p{L}\p{N}])(?:instead of|rather than|as opposed to|in place of|except(?: for)?|excluding|other than)\s(?:\p{L}+ing\s+(?:with|in|on|for)\s)?` +
      thing("to|for|in|on|at|when|while|where|so|since|which|that|who"),
    "giu",
  ),
];

const NOT_OPTIONAL = [words("(?:not|isn't|aren't) (?:an? )?option(?:al)?|non-optional")];

interface Mark extends Span {
  cue: Cue;
  /** Names what is not asked for inside itself: "no degree required". */
  isWhole: boolean;
}

/** Apostrophes only, so that every offset stays the same. */
const plain = (text: string) => text.replace(/[\u2018\u2019]/g, "'");

/** The cues of a text, without those that are part of another, as in "not required". */
function marksOf(original: string): Mark[] {
  const text = plain(original);
  const marks: Mark[] = [];
  const add = (patterns: RegExp[], cue: Cue, isWhole = false) => {
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const mark = { start: match.index, end: match.index + match[0].length, cue, isWhole };
        // "No travel, 5 years of Java required" is no list, and only one thing is negated. Nor is
        // "No Java or Go, Python required": in a list, the "or" comes after the last comma.
        const comma = match[0].lastIndexOf(",");
        if (isWhole && comma !== -1 && !/\b(?:or|nor|oder|ou)\b/i.test(match[0].slice(comma))) continue;
        if (!marks.some((other) => mark.start < other.end && other.start < mark.end)) marks.push(mark);
      }
    }
  };
  add(NOT_OPTIONAL, "REQUIRED");
  add(NOTHING_NEEDED, "NEGATED", true);
  add(NOT_NEEDED, "NEGATED");
  add(OPTIONAL, "PREFERRED");
  add(NEEDED, "REQUIRED");
  return marks.sort((a, b) => a.start - b.start);
}

/**
 * The parts of a text that name something only to leave it out: "no Kubernetes", "but not
 * PHP", "instead of Java". Unlike a cue, they say nothing about the words around them.
 * English only. Phrases with a cue, such as "no degree required", are left to the cues.
 */
export function exclusionsOf(original: string): Span[] {
  const text = plain(original);
  const marks = marksOf(text);
  return EXCLUDING.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length })),
  ).filter(({ start, end }) => !marks.some((mark) => mark.start < end && start < mark.end));
}

const FILLER =
  /^(?:be|being|been|but|though|although|however|if|no|not|strictly|absolutely|also|very|highly|too|just|only|then|so|yet|still|nor|must|prior|previous|ist|sind|est|sont|es|son|é|è|são|sono|a|an|um|uma|een|el|la|le|die|der|das|です|ます)$/iu;
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}+#'.-]*/gu;
/** Whether a text names nothing that a requirement could be about. */
const saysNothing = (text: string) =>
  [...text.matchAll(WORD)].every(([word]) => {
    const bare = word.replace(/[.'-]+$/, "");
    return isScaffolding(bare) || FILLER.test(bare);
  });
const without = (text: string, marks: readonly Span[]) =>
  marks.reduceRight((rest, { start, end }) => `${rest.slice(0, start)} ${rest.slice(end)}`, text);

/** What remains of "no experience required" is "experience", which names nothing either. */
const insideOf = (text: string) => plain(text).replace(words(NEED, "no|neither|none of"), " ");

/** Cues in one text count together. "Not required, but a plus" is optional. */
const strongest = (cues: readonly Cue[]): Cue | null =>
  (["PREFERRED", "NEGATED", "REQUIRED"] as const).find((cue) => cues.includes(cue)) ?? null;

/** Text that only says how much the text before it matters, such as "(not required)". */
export function isRemark(text: string): boolean {
  const marks = marksOf(text);
  return (
    marks.length > 0 &&
    saysNothing(without(text, marks)) &&
    marks.every(({ isWhole, start, end }) => !isWhole || saysNothing(insideOf(text.slice(start, end))))
  );
}

/** What a heading says about everything below it. */
export function headingCue(heading: string): Cue | null {
  const cues = marksOf(heading).map(({ cue }) => cue);
  // "Required and preferred skills" says nothing about each one.
  return cues.includes("REQUIRED") && cues.includes("PREFERRED") ? null : strongest(cues);
}

export interface Clause extends Span {
  cue: Cue | null;
}

const SEPARATOR =
  /(?<hard>,?\s+(?:but|however|although|though|whereas|while|aber|jedoch|mais|pero|mas)\s+)|(?<semicolon>\s*[;；]\s*)|(?<and>,?\s+(?:and|und|et|y|&)\s+)|(?<comma>\s*[,，、]\s*)/giu;
type Joiner = "hard" | "semicolon" | "and" | "comma";

interface Piece extends Span {
  joiner: Joiner;
  cue: Cue | null;
  /** Where the cue is: before what it is about, after it, both in one, or on its own. */
  position: "BEFORE" | "AFTER" | "WITHIN" | "ALONE" | null;
}

function piecesOf(text: string): Piece[] {
  const marks = marksOf(text);
  const pieces: Piece[] = [];
  const add = (start: number, end: number, joiner: Joiner) => {
    const part = text.slice(start, end);
    if (part.trim() === "") return;
    const own = marks.filter((mark) => mark.start >= start && mark.end <= end);
    const cue = strongest(own.map((mark) => mark.cue));
    const mark = own.find((candidate) => candidate.cue === cue);
    let position: Piece["position"] = null;
    if (mark) {
      const before = text.slice(start, mark.start);
      if (isRemark(part)) position = "ALONE";
      else if (saysNothing(before)) {
        const names = mark.isWhole && !saysNothing(insideOf(text.slice(mark.start, mark.end)));
        position = names ? "WITHIN" : "BEFORE";
      } else position = before.lastIndexOf("(") > before.lastIndexOf(")") ? "WITHIN" : "AFTER";
    }
    pieces.push({ start, end, joiner, cue, position });
  };
  for (const sentence of sentencesOf(text)) {
    let start = sentence.start;
    let joiner: Joiner = "hard";
    for (const match of text.slice(sentence.start, sentence.end).matchAll(SEPARATOR)) {
      const at = sentence.start + match.index;
      if (marks.some((mark) => mark.start < at && at < mark.end)) continue;
      // "1,000 users" is not a list.
      if (match[0] === "," && /\d/.test(text[at + 1] ?? "")) continue;
      // "Stay calm while deploying" is one statement. "Go is required while Rust is a plus" is two.
      if (
        /while/i.test(match[0]) &&
        !(
          marks.some((mark) => mark.start >= start && mark.end <= at) &&
          marks.some((mark) => mark.start >= at && mark.end <= sentence.end)
        )
      ) continue;
      add(start, at, joiner);
      start = at + match[0].length;
      joiner = (["hard", "semicolon", "and", "comma"] as const).find((name) => match.groups?.[name]) ?? "comma";
    }
    add(start, sentence.end, joiner);
  }
  return pieces;
}

const wordCount = (text: string) => [...text.matchAll(WORD)].length;

/**
 * Splits a statement into parts that each have one cue, or none, so that "Python is
 * required, Docker is a plus" does not make both optional.
 */
export function clausesOf(text: string): Clause[] {
  const clauses: Clause[] = [];
  /** Pieces that the next cue may be about. */
  let pending: Piece[] = [];
  /** The cue before the last clause also covers the pieces after it: "Ideally Go, Rust". */
  let isOpen = false;
  const close = (pieces: readonly Span[], cue: Cue | null) => {
    const [first] = pieces;
    const end = pieces.at(-1)?.end;
    if (first && end !== undefined) clauses.push({ start: first.start, end, cue });
  };
  const flush = () => {
    close(pending, null);
    pending = [];
  };

  for (const piece of piecesOf(text)) {
    const last = clauses.at(-1);
    const { cue, position, joiner } = piece;
    if (position === "ALONE") {
      if (pending.length > 0) {
        close([...pending, piece], cue);
        pending = [];
        isOpen = false;
      } else if (last) {
        last.end = piece.end;
        last.cue = strongest([last.cue, cue].filter((item) => item !== null));
      } else {
        close([piece], cue);
        isOpen = true;
      }
      continue;
    }
    if (joiner === "hard") isOpen = false;
    if (joiner === "hard" || joiner === "semicolon") flush();
    if (position === null) {
      if (isOpen && last) last.end = piece.end;
      else pending.push(piece);
      continue;
    }
    if (position === "AFTER") {
      // "Docker and Helm are a plus" is about both. "Strong Python skills, Docker is a plus" is not.
      const isList =
        joiner === "and" ||
        /(?<![\p{L}])(?:or|oder|ou|are|sind|sont|son|são|sono|zijn)(?![\p{L}])/iu.test(text.slice(piece.start, piece.end)) ||
        pending.every(({ start, end }) => wordCount(text.slice(start, end)) <= 2);
      if (!isList) flush();
      close([...pending, piece], cue);
      pending = [];
      isOpen = false;
      continue;
    }
    flush();
    close([piece], cue);
    isOpen = position === "BEFORE";
  }
  flush();
  return clauses;
}
