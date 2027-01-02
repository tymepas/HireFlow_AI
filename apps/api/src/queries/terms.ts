/** Different spellings of the same term, and verb forms the endings below miss. */
const SAME: Record<string, string> = {
  k8s: "kubernetes",
  postgres: "postgresql",
  js: "javascript",
  ts: "typescript",
  golang: "go",
  apis: "api",
  built: "build",
  led: "lead",
  leader: "lead",
  leadership: "lead",
};

/** "mentoring", "mentored" and "mentors" all become "mentor". */
function stem(original: string): string {
  const word = SAME[original] ?? original;
  for (const ending of ["ing", "ed", "s"]) {
    if (word.endsWith(ending) && !word.endsWith("ss") && word.length - ending.length >= 4) {
      return word.slice(0, -ending.length);
    }
  }
  return word;
}

export interface Term {
  term: string;
  /** As written, in lower case. */
  word: string;
  /** Where the word starts. */
  at: number;
}

/** The comparable words of a text and where they are, in order. */
export const termsAt = (text: string): Term[] =>
  [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}+#.]*/gu)].map((match) => {
    const word = match[0].normalize("NFKC").toLowerCase().replace(/\.+$/, "");
    return { term: stem(word), word, at: match.index };
  });
export const termsOf = (text: string): string[] => termsAt(text).map(({ term }) => term);

/** Whether a text contains every word of a topic, in any order. */
export const mentions = (text: string, topic: string): boolean => {
  const present = new Set(termsOf(text));
  const wanted = termsOf(topic);
  return wanted.length > 0 && wanted.every((term) => present.has(term));
};
