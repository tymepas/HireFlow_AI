/** What the lines under a heading are. OTHER: only a line that asks for something counts. */
export type Section = "REQUIRED" | "PREFERRED" | "RESPONSIBILITY" | "IGNORED" | "OTHER";

/** Longer lines are text, not headings. */
export const MAX_HEADING = 60;

const HEADINGS: [Section, RegExp][] = [
  ["OTHER", /^about (?:the|this) (?:role|job|position|opportunity)$/i],
  [
    "IGNORED",
    /^(?:about\b.*|who we are|why (?:join )?(?:us|work)\b.*|(?:our )?(?:benefits|perks|culture|values|mission)(?: (?:and|&) \w+)?|what we offer|we offer|compensation|salary(?: range)?|pay|location|how to apply|(?:the )?(?:hiring|interview|application) process|equal (?:employment )?opportunity\b.*)$/i,
  ],
  [
    "IGNORED",
    /^(?:(?:(?:what|things|skills) )?you (?:(?:do|will) not|(?:do|wo)n['\u2019]?t) need(?: to (?:have|know|bring))?|not (?:required|needed|necessary))$/i,
  ],
  [
    "PREFERRED",
    /^(?:(?:preferred|desired|desirable|optional|bonus|additional)(?: (?:qualifications?|skills?|requirements?|experience|points))?|nice[- ]to[- ]haves?|good[- ]to[- ]haves?|pluses)$/i,
  ],
  [
    "RESPONSIBILITY",
    /^(?:(?:key |main |core |your |job |role )?(?:responsibilities|duties)|what you(?:['\u2019]ll| will) (?:do|be doing|work on)|(?:in this role,? )?you will)$/i,
  ],
  [
    "REQUIRED",
    /^(?:(?:minimum |basic |key |core |technical |essential |required |job |your )*(?:requirements?|qualifications?|skills?|experience|education|certifications?)(?: (?:and|&) (?:requirements?|qualifications?|skills?|experience|education|certifications?))?|required|must[- ]haves?|essential|what (?:you(?:['\u2019]ll| will)? (?:need|bring)|we(?:['\u2019]re| are) looking for|we need)|who you are|you have|you bring)$/i,
  ],
];
/** The section that a heading starts, or undefined for a heading or line of any other kind. */
export const sectionOf = (heading: string) =>
  heading.length <= MAX_HEADING
    ? HEADINGS.find(([, pattern]) => pattern.test(heading))?.[0]
    : undefined;

export const BULLET = /^(?:[-*\u2022\u25cf\u25aa\u25e6\u2013]|\d{1,2}[.)])\s+/;
