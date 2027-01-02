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

/** The comparable words of a text, in order. */
export const termsOf = (text: string): string[] =>
  (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#.]*/gu) ?? [])
    .map((word) => word.replace(/\.+$/, ""))
    .map(stem);

/** Whether a text contains every word of a topic, in any order. */
export const mentions = (text: string, topic: string): boolean => {
  const present = new Set(termsOf(text));
  const wanted = termsOf(topic);
  return wanted.length > 0 && wanted.every((term) => present.has(term));
};
