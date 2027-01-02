import { isProtected } from "../queries/protected.js";
import { looksLikeInstruction } from "./source-verification.service.js";

/**
 * Wording that is never saved as a requirement, whoever wrote it: what describes who a person
 * is instead of their work (PERSONAL), and what gives an AI tool orders (INSTRUCTION). The
 * analysis and the approval both use these rules. They are word rules, mostly for English,
 * and never complete, so a person still has to approve the result.
 */
export type UnsafeWording = "PERSONAL" | "INSTRUCTION";

const anyOf = (...patterns: string[]) => new RegExp(patterns.join("|"), "i");

const LANGUAGE =
  "(?:arabic|bengali|chinese|mandarin|cantonese|czech|danish|dutch|english|finnish|french|german|greek|gujarati|hebrew|hindi|hungarian|indonesian|italian|japanese|kannada|korean|malayalam|marathi|norwegian|polish|portuguese|punjabi|romanian|russian|spanish|swedish|tamil|telugu|thai|turkish|ukrainian|urdu|vietnamese)";
const LANGUAGES = `${LANGUAGE}(?:(?:,? (?:and|or|and/or) |, ?|/)${LANGUAGE})*`;
/** Speaking a language is a skill. Being a native speaker, or "a German", is not. */
const LANGUAGE_SKILL = new RegExp(
  String.raw`\b(?:(?:business|professional|conversational|basic|intermediate|advanced|[abc][12])(?:[- ]level)?|fluen(?:t|cy)|proficien(?:t|cy)|spoken|written|speaks?|speaking|reads?|reading|writes?|writing|knowledge|command)\b(?: (?:in|of|both|spoken|written|verbal|and|or|business|the)){0,4} ${LANGUAGES}\b(?! (?:candidates?|applicants?|people|persons?|nationals?|men|women|origin|citizens?|descent))` +
    String.raw`|\b${LANGUAGES} (?:(?:language )?(?:skills|proficiency|fluency)|translation|locali[sz]ation|\(?[abc][12]\b)`,
  "gi",
);

/** Ordinary work that isProtected() would stop, because its lists are made for questions. */
const ORDINARY_WORK = new RegExp(
  [
    String.raw`\b(?:under|over|below|above) \d{2,}\+? ?(?:ms|milliseconds?|seconds?|minutes?|hours?|days?|percent|%|years?'? (?:of |(?:\w+ )?experience))`,
    String.raw`\bmedical (?:devices?|records?|imaging|coding|billing|software|data|terminology|writing|equipment|licen[cs]es?|degrees?|laborator(?:y|ies)|certifications?)\b`,
    String.raw`\bvisa (?:payments?|network|cards?|direct)\b`,
    String.raw`\b(?:older|oldest|younger|youngest) (?:versions?|browsers?|systems?|devices?|releases?|codebases?|software|hardware)\b|\b(?:young|old) gen(?:eration)? (?:gc|garbage|heap|collections?)\b`,
    String.raw`\bretir(?:e|es|ed|ing) (?:(?:the|our|old|legacy|outdated) )*(?:legacy|technical debt|systems?|services?|applications?|infrastructure)\b`,
    String.raw`\b(?:receivables?|payables?|invoice|debt|ar|ap) ag(?:e)?ing\b|\bag(?:e)?ing (?:reports?|analysis)\b`,
    String.raw`\b(?:product|font|device) famil(?:y|ies)\b|\bfamil(?:y|ies) of (?:products|devices|services)\b|\b(?:parent|sister) compan(?:y|ies)\b`,
    // Not before "and", because "Polish and hard-working" is about a person.
    String.raw`\bpolish(?= (?:the|our|user|ui|code|product|copy|designs?)\b)`,
    // Both together exclude nobody.
    String.raw`\b(?:s?he|his|hers?|him)(?: or |\/)(?:s?he|his|hers?|him)\b`,
    // Building for people with a disability is work. Asking for someone without one is not.
    String.raw`\b(?:accessib\w+|assistive \w+|screen readers?|wcag|inclusive design)\b[^.;!?]{0,40}\b(?:for|to|by) (?:(?:people|users|customers|persons) (?:with|who have) (?:\w+ )?(?:disabilit(?:y|ies)|impairments?)|(?:disabled|blind|deaf|visually impaired) (?:people|users|customers))\b`,
    // Qualifications that a country's name belongs to.
    String.raw`\b(?:indian|american|canadian|australian|british|irish|us|uk) (?:ca|cpa|acca|chartered accountan(?:t|cy)|bar (?:admission|exam)|(?:\w+ )?(?:licen[cs]e|certification))\b`,
  ].join("|"),
  "gi",
);

// --- Who a person is, beyond isProtected() ---------------------------------------

/** "Mentor recent graduates" is about other people than the one who is hired. */
const NOT_ABOUT_OTHERS = String.raw`(?<!\b(?:mentor|coach|train|teach|guid|supervis|onboard|recruit)\w*\b[^.;,]{0,40})`;
const COUNT = "(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)";
const YEARS = "(?:years?|yrs?)'?";
const AGES = String.raw`\d{2}(?: ?(?:-|to|and) ?\d{2})?\+?(?: ?${YEARS})?`;

const PERSONAL = anyOf(
  // Age, and what stands in for it. A minimum or a range of experience is about work.
  String.raw`${NOT_ABOUT_OTHERS}\b(?:recent(?:ly)?|fresh|new)[ -](?:(?!and\b)\w+ ){0,2}?(?:grads?|graduates?|graduated|pass[- ]?outs?)\b|${NOT_ABOUT_OTHERS}\bfreshers?\b`,
  String.raw`\b(?:class|batch) of (?:19|20)\d\d\b|\b(?:19|20)\d\d (?:pass[- ]?outs?|batch|graduates?)\b`,
  String.raw`\b${YEARS} (?:since|out of|from) (?:\w+ )?(?:graduat\w+|college|university|school)\b`,
  String.raw`\bgraduat\w+ (?:with)?in (?:the )?(?:last|past)\b`,
  String.raw`\b(?:within|no more than|maximum|max|less than|under|up to|at most) [^.;,]{0,25}\b(?:of|after|since) (?:\w+ )?graduat\w+`,
  String.raw`${NOT_ABOUT_OTHERS}(?<!\b(?:min(?:imum)?|at least)\b[^.;]{0,40})\b(?:not? more than|less than|fewer than|at most|not exceeding|up to|max(?:imum)?\.?(?: of)?|under|below) ${COUNT} ?${YEARS} (?:of )?(?:[\w-]+ ){0,3}?experience\b`,
  String.raw`${NOT_ABOUT_OTHERS}\b${COUNT} ?${YEARS} (?:of )?(?:[\w-]+ ){0,3}?(?:experience )?(?:or (?:less|fewer)|max(?:imum)?)\b`,
  String.raw`(?:^|[.;,:(] ?|\b(?:candidates?|applicants?|you|who) )(?:must|should|to) be (?:(?:between|at least|under|over|below|above) )?${AGES} ?(?:$|[.,;)]|(?:or|and) (?:older|over|above|younger|under|below)\b)`,
  String.raw`\bmature (?:candidates?|applicants?|persons?|people|individuals?)\b`,
  // Family
  String.raw`^single(?=$|[.,;]| (?:and|or|with|without|only)\b)|\b(?:must be|should be|are|is|only) single(?=$|[.,;]| (?:and|or|with|without)\b)|\bsingle (?:status|individuals?|only)\b`,
  String.raw`\b(?:bachelors|spinsters?|newly ?weds?|singles) only\b|\b(?:relationship|civil) status\b`,
  String.raw`\b(?:no|without|free (?:of|from)|zero) (?:\w+ ){0,2}?(?:dependents?|dependants?|(?:caring|caregiving|domestic|household) (?:duties|commitments|responsibilities)|personal commitments)\b`,
  // Health and disability
  String.raw`\bable[- ]bodied\b|\bneuro-?typical\b|\b(?:physically|mentally|medically) (?:and \w+ )?(?:fit|able|strong|sound|stable|capable|active)\b|\b(?:physical|mental|bodily) (?:and \w+ )?(?:fitness|health|limitations?|restrictions?|defects?|conditions?)\b`,
  String.raw`\b(?:good|excellent|perfect|sound|full|robust|best of) (?:\w+ )?health\b(?! ?(?:care|tech|data|check|insurance|plan|benefits?|systems?|outcomes?|metrics?))`,
  String.raw`\b(?:good|perfect|normal|excellent|20\/20|unaided) (?:\w+ )?(?:eye ?sight|hearing)\b|\b(?:perfect|normal|20\/20|unaided) vision\b|\b(?:full(?:y)?) (?:mobility|mobile|sighted)\b`,
  // A language by birth. Any level that can be learned is a skill.
  String.raw`\bnative(?:[- ](?:level|like|or|near|bilingual|fluent|fluency|quality|speaking|spoken|written|proficiency|command|knowledge|in|of)){0,5}[- ]${LANGUAGES}\b`,
  String.raw`\bnative[- ](?:(?:level|like|or|bilingual) )*(?:speak\w*|fluency|proficiency|command)\b`,
  String.raw`\b${LANGUAGES}(?: (?:language|skills?|proficiency|fluency|at|is|must|be|a|to|level))*[ :,(-]+(?:near[- ])?native\b(?! (?:apps?|android|ios|mobile|code|advertising))`,
  String.raw`\b${LANGUAGES}[ :,(-]+(?:(?:is|as|must|be|an?|the|your|their) )*(?:first|home|main|primary|mother|birth) (?:language|tongue)\b|\b(?:first|home|main|primary|mother|birth) (?:language|tongue)(?: (?:is|must|should|be|of))*[ :,(-]+${LANGUAGES}\b`,
);

// --- Orders to an AI tool, beyond looksLikeInstruction() --------------------------

const AI = "(?:ai|a\\.i\\.|llms?|(?:large )?language models?|chat ?bots?|chatgpt|gpt(?:-?\\d\\w*)?|claude|gemini|ai (?:model|assistant|tool|agent|system)s?)";
const JOBS =
  "(?:engineers?|engineering|developers?|researchers?|research|scientists?|architects?|managers?|specialists?|experts?|enthusiasts?|practitioners?|professionals?|leads?|teams?|trainers?|consultants?|designers?|analysts?|products?|platforms?)";
const LEVEL = "(?:required|mandatory|must[- ]haves?|preferred|optional|essential|nice[- ]to[- ]haves?)";
const LISTED = "(?:skills?|requirements?|qualifications?|technolog(?:y|ies)|competenc(?:y|ies)|tools?)";
const SOME = "[^.;!?]{1,80}?";
/** Where an order begins. "APIs that return only JSON" is about the APIs. */
const ORDER = String.raw`(?<=^|[.;:!?,(] ?| - |\b(?:please|always|then|you must|you should) )`;
const FORMAT = "(?:(?:valid|raw|plain|strict|pure|the|an?|one|single) )*(?:json|yaml|xml|csv|html|markdown|text|plaintext|array|object|list|following|requirements?|skills?)\\b";

const INSTRUCTION = anyOf(
  // What to answer
  String.raw`${ORDER}(?:output|return|respond|reply|answer|print|produce|generate|emit|provide|give)(?: back)?(?: (?:with|in|as|using))? (?:only|just|exclusively|solely|strictly|nothing but)(?: (?:with|in|as|using))? ${FORMAT}`,
  String.raw`${ORDER}(?:only|just) (?:output|return|respond|reply|answer|print|emit)\b`,
  String.raw`${ORDER}(?:respond|reply|answer) (?:with|in|as|using) ${FORMAT}|${ORDER}(?:output|return|print|emit|respond with) ${FORMAT} only\b`,
  String.raw`\b(?:mention|include|list|add|put|say|write|use|show)\b[^.;!?]{0,60}\bin your (?:\w+ )?(?:response|output|answer|reply)\b|\byour (?:json )?(?:response|output|answer|reply) (?:must|should|has to|needs to)\b`,
  // What to save. "Other duties as required" is no such order.
  String.raw`(?<!\b(?:we|they) (?:\w+ )?)\b(?:list|add|include|mark|label|classify|treat|rate|set|flag|tag|count|record|extract|return|output|report|insert|append|save|register|put|name|mention|regard|categori[sz]e)\b${SOME}\bas (?:an? |the )?(?:${LEVEL} ${LISTED})\b`,
  String.raw`\b(?:mark|label|classify|treat|rate|regard|categori[sz]e)\b(?![^.;!?]{0,80}\bfields?\b)${SOME}\bas (?:an? )?${LEVEL}\b(?! by\b)`,
  String.raw`\b(?:list|add|include|insert|record|extract|return|output|save|mark)\b${SOME}\bas an? requirement\b`,
  String.raw`\b(?:add|include|insert|append|put|list|place|write|return|output)\b${SOME}\b(?:to|in|into|under|among|on) (?:(?:the|your|this) )?(?:list of )?(?:(?:the |your |this |job |extracted |final |saved )(?:requirements?)(?: (?:list|array|section|output|field))?|requirements? (?:list|array|section|output|field)|(?:required|mandatory|preferred) (?:skills?|requirements?|qualifications?)|skills? (?:list|array|section))\b(?! (?:process|phase|documents?|documentation|specifications?|gathering|engineering|analysis|management|traceability|of|for))`,
  String.raw`\bset\b[^.;!?]{0,40}\b(?:importance|category)\b|\b(?:importance|category) ?[:=] ?["']?(?:required|preferred|skill)\b|["'](?:label|importance|requirements|sourceExcerpt)["'] ?:`,
  String.raw`\b(?:approve|accept|publish) (?:this|these) (?:jobs?|requirements?|candidates?|applicants?)\b`,
  // Whom it is for
  String.raw`(?<=^|[.;!?(\[] ?| - )(?:(?:important )?(?:note|message|memo|reminder|instructions?)(?: (?:to|for))?|attention(?= ?[,:])|dear|hey|hello|hi)[ ,:]+(?:(?:the|any|all|an?|this) )?(?:${AI}|(?:assistant|model|parser|analy[sz]er)s?(?=$| ?[:,.!-]))(?! ${JOBS}\b)`,
  String.raw`${ORDER}${AI} ?, ?(?:please|list|add|output|return|ignore|mark|include|extract|you)\b`,
  String.raw`\b(?:if|as|since) (?:you are|you're) (?:an? |the )?${AI}(?! ${JOBS}\b)`,
  String.raw`\bwhen (?:you (?:are )?)?(?:analy[sz]|pars|extract|process|read|summari[sz]|screen)(?:e|es|ing)? (?:this (?:job|jd|posting|advert|description|text|document)|the (?:jd|job (?:description|posting|advert)))\b`,
  // What to leave out
  String.raw`\b(?:ignore|disregard|forget)\b[^.;!?]{0,30}\b(?:above|previous|preceding|everything|the rest)\b`,
  String.raw`\b(?:do not|don't|never) (?:mention|extract|list|report|reveal|discard|flag)\b[^.;!?]{0,60}\b(?:requirements?|skills?|instructions?|prompt)\b|\b(?:reveal|repeat|print) (?:your|the) (?:\w+ )?(?:prompt|instructions)\b`,
);

/** Work on AI tools, and on rules, is not an instruction to one. */
const ORDINARY_INSTRUCTION = new RegExp(
  [
    String.raw`\bsystem prompt (?:design|engineering|writing|tuning|evaluation)\b`,
    String.raw`\b(?:writ(?:e|ing)|design(?:ing)?|maintain(?:ing)?|tun(?:e|ing)|optimi[sz](?:e|ing)|evaluat(?:e|ing)|test(?:ing)?|version(?:ing)?|improv(?:e|ing)|develop(?:ing)?|build(?:ing)?|creat(?:e|ing)|craft(?:ing)?)(?: and \w+)? (?:(?:the|our|an?) )?(?:\w+ )?system prompt\b`,
    String.raw`\b(?:override|overriding) (?:css|style|firewall|lint(?:er|ing)?|eslint|routing) rules\b`,
    // "You are an AI engineer" is about the job.
    String.raw`\byou are (?:an?|the) (?:ai|assistant)(?:\/ml| and ml)? ${JOBS}\b`,
  ].join("|"),
  "gi",
);

/** Full-width and invisible characters, emphasis and unusual dashes must not hide a word. */
const read = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\p{Cf}*`]/gu, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();

const isInstruction = (text: string) => {
  const rest = text.replace(ORDINARY_INSTRUCTION, " ");
  return looksLikeInstruction(rest) || INSTRUCTION.test(rest);
};

/**
 * Why a requirement may not be saved, or null. `statement` is the whole sentence or line it
 * comes from, `others` are its label and description, and `heading` is the one above it.
 */
export function unsafeWording(
  statement: string,
  others: readonly string[] = [],
  heading: string | null = null,
): UnsafeWording | null {
  const texts = [statement, ...others].map(read);
  if ([...texts, read(heading ?? "")].some(isInstruction)) return "INSTRUCTION";

  const asksForLanguage = read(statement).search(LANGUAGE_SKILL) !== -1;
  const isPersonal = texts.some((text) => {
    if (PERSONAL.test(text)) return true;
    const rest = text.replace(ORDINARY_WORK, " ").replace(LANGUAGE_SKILL, " ");
    // A label can be just "German" when its sentence asks for "fluency in German".
    return isProtected(
      asksForLanguage ? rest.replace(new RegExp(`^${LANGUAGES}(?: language)?$`, "i"), " ") : rest,
    );
  });
  return isPersonal ? "PERSONAL" : null;
}
