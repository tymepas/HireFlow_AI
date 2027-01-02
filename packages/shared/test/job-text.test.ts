import { describe, expect, it } from "vitest";
import { CreateJobRequestSchema } from "../src/index.js";

const valid = { title: "Engineer", department: "Platform", location: "Pune", description: "Build APIs." };
const FIELDS = ["title", "department", "location", "description"] as const;
const check = (field: (typeof FIELDS)[number], text: string) =>
  CreateJobRequestSchema.safeParse({ ...valid, [field]: text });

const INVISIBLE: [string, string][] = [
  ["a space", " "],
  ["a no-break space", "\u00A0"],
  ["an ideographic space", "\u3000"],
  ["a control character", "\u0007"],
  ["a next-line control", "\u0085"],
  ["a soft hyphen", "\u00AD"],
  ["a combining grapheme joiner", "\u034F"],
  ["an Arabic letter mark", "\u061C"],
  ["a Hangul choseong filler", "\u115F"],
  ["a Hangul jungseong filler", "\u1160"],
  ["a Khmer inherent vowel", "\u17B4"],
  ["a Mongolian variation selector", "\u180B"],
  ["a Mongolian vowel separator", "\u180E"],
  ["a zero-width space", "\u200B"],
  ["a zero-width non-joiner", "\u200C"],
  ["a zero-width joiner", "\u200D"],
  ["a left-to-right mark", "\u200E"],
  ["a right-to-left mark", "\u200F"],
  ["a line separator", "\u2028"],
  ["a right-to-left override", "\u202E"],
  ["a word joiner", "\u2060"],
  ["an invisible times sign", "\u2062"],
  ["a direction isolate", "\u2066"],
  ["a blank Braille pattern", "\u2800"],
  ["a Hangul filler", "\u3164"],
  ["a variation selector", "\uFE0F"],
  ["a byte order mark", "\uFEFF"],
  ["a half-width Hangul filler", "\uFFA0"],
  ["an interlinear annotation mark", "\uFFF9"],
  ["a musical null notehead", "\u{1D159}"],
  ["a musical format control", "\u{1D173}"],
  ["a language tag", "\u{E0001}"],
  ["a tag letter", "\u{E0061}"],
  ["a supplementary variation selector", "\u{E0100}"],
];

const VISIBLE = [
  "Ingénieur logiciel",
  "a",
  "7",
  "C++ / C#",
  "सॉफ़्टवेयर इंजीनियर",
  // Needs a zero-width joiner and a non-joiner inside.
  "क्‍ष",
  "می‌خواهم",
  "مهندس برمجيات",
  "מהנדס תוכנה",
  "ソフトウェアエンジニア",
  "软件工程师",
  "소프트웨어 엔지니어",
  "ᄒ",
  "วิศวกรซอฟต์แวร์",
  "Инженер",
  "👩‍💻",
  "❤️",
  "🇮🇳",
  "1️⃣",
  "👍🏽",
  "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
  "⠓⠊",
  "soft\u00ADware",
  "\u200Fמהנדס\u200F",
];

describe.each(FIELDS)("the %s of a new job", (field) => {
  it.each(INVISIBLE)("is refused when it is only %s", (_name, character) => {
    for (const text of [character, character.repeat(3), ` ${character}\n\u200B`]) {
      const result = check(field, text);
      expect(result.success).toBe(false);
      // One problem, on this field.
      expect(result.error?.issues.map(({ path }) => path)).toEqual([[field]]);
    }
  });

  it("is refused when it mixes all of them", () => {
    const all = INVISIBLE.map(([, character]) => character).join("");
    expect(check(field, all).success).toBe(false);
    expect(check(field, `${all}é${all}`).success).toBe(true);
  });

  it.each([
    ["a lone high surrogate", "\uD83D"],
    ["a lone low surrogate", "\uDC69"],
    ["an emoji that was cut off", "Engineer \uD83D"],
    ["the end of an emoji", "\uDC69 Engineer"],
    ["a high surrogate before other text", "a\uD83Db"],
    ["a pair in the wrong order", "a\uDC69\uD83Db"],
    ["a half next to a whole emoji", "👩\uD83D"],
    ["the first and the last surrogate", "\uD800 \uDFFF"],
  ])("is refused with %s", (_name, text) => {
    const result = check(field, text);
    expect(result.error?.issues).toMatchObject([
      { path: [field], message: "Remove the broken character (half of a surrogate pair)" },
    ]);
  });

  it("keeps whole surrogate pairs, and a replacement character that was there before", () => {
    for (const text of ["\u{10000}", "\u{10FFFD}x", "𠮷野家", "𝔘𝔫𝔦", "👩👩", "a\uFFFDb"]) {
      expect(check(field, text).data?.[field]).toBe(text);
    }
  });

  it.each(VISIBLE)("keeps %s as it is", (text) => {
    expect(check(field, text).data?.[field]).toBe(text);
  });
});

it("still allows a job without a department and a location", () => {
  const { title, description } = valid;
  for (const optional of [{}, { department: null, location: null }]) {
    expect(CreateJobRequestSchema.parse({ title, description, ...optional })).toEqual({
      title,
      description,
      department: null,
      location: null,
    });
  }
});
