import { KNOWN_SKILLS } from "./vocabulary.js";

const SKILLS = new Set(KNOWN_SKILLS.map((name) => name.toLowerCase()));
const isSkill = (word: string) => SKILLS.has(word.toLowerCase());

/** One term that is written with a slash. Any other slash can mean "and" or "or". */
const SLASH_TERM = /^(?:ci\/cd|tcp\/ip|ui\/ux|ux\/ui|pl\/sql|a\/b|i\/o)$/i;

/**
 * Writes "&" and "+" between topics as "and". Joined without spaces, they only count
 * between two known skills, so "C++" and "R&D" stay as they are.
 */
export const spellOutOperators = (question: string): string =>
  question
    .replace(/\s[&+]\s/g, " and ")
    .replace(/[^\s,;?!()]+/g, (token) => {
      const [, left = "", right = ""] = /^(.+?(?:\+\+)?)[&+]([^&+].*)$/.exec(token) ?? [];
      return isSkill(left) && isSkill(right) ? `${left} and ${right}` : token;
    });

export const hasUnclearSlash = (question: string): boolean =>
  /(?:^|\s)\/|\/(?:\s|$)/.test(question) ||
  question
    .split(/[\s,;?!()]+/)
    .some((token) => token.includes("/") && !SLASH_TERM.test(token.replace(/\.$/, "")));
