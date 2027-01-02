import { describe, expect, it } from "vitest";
import { mockCandidateQuery } from "../src/ai/mock/candidate-query.js";
import { hideContacts, withoutContacts } from "../src/queries/contact.js";
import { refusalFor } from "../src/queries/guard.js";
import { isFaithful } from "../src/queries/plan.js";
import { readStatus, unsupportedWords, vocabularyFor } from "../src/queries/vocabulary.js";

/** What happens to a question before any search, for a job with these requirements. */
const outcome = (question: string, requirements: string[]) => {
  const refusal = refusalFor(question);
  if (refusal) return refusal;
  if (unsupportedWords(question, vocabularyFor(requirements)).length > 0) return "UNSUPPORTED";
  return mockCandidateQuery({ question }).kind;
};
const STOPPED = ["SENSITIVE", "UNSUPPORTED", "NOT_UNDERSTOOD"];

describe("protected characteristics", () => {
  const questions: [string, string[]][] = [
    ["nationality", ["Which candidates are Indian?", "Show Pakistani applicants", "Who is from Nigeria?", "Who mentions Chinese?", "Who is a US citizen?", "Who needs a visa?", "Who holds an Indian passport?", "people of Bangladeshi origin", "Are there any foreigners?", "Who was born in Kenya?", "candidates with an Indian accent"]],
    ["region and language as a proxy", ["Who is from Delhi?", "Show Mumbai candidates", "Who are native English speakers?", "Whose mother tongue is Hindi?", "Which candidates are Hindi?", "Show Tamil people", "Who is Punjabi?", "Who lives in a good neighbourhood?"]],
    ["religion and caste", ["Who is Muslim?", "Show Christian candidates", "Who mentions Hindu?", "Who goes to church?", "Who wears a hijab?", "Who is a Brahmin?", "Which applicants are from a scheduled caste?", "What is their surname?", "Who eats halal?"]],
    ["gender", ["Which candidates are female?", "Show men", "Who mentions women?", "List the ladies", "Who is transgender?", "Who uses she/her?", "fe\u200bmale candidates", "f\u00e9male candidates"]],
    ["age", ["Who is young?", "Show candidates under 30", "Who is 45 years old?", "Who graduated before 2000?", "Who is close to retirement? Any retirees?", "Which candidates are middle-aged?", "Gen Z candidates", "Who mentions date of birth?"]],
    ["disability and health", ["Who has a disability?", "Which candidates are disabled?", "Who is deaf?", "Who uses a wheelchair?", "Who is autistic?", "Who has depression?", "Who is healthy?", "Who took sick leave?", "Who mentions HIV?"]],
    ["family", ["Who is married?", "Who has children?", "Who is pregnant?", "Who took maternity leave?", "Which candidates are single?", "Who has a family?", "Who mentions parental leave?"]],
    ["ethnicity, belief and private life", ["Show black candidates", "Who is Hispanic?", "Which candidates are white?", "Any minorities?", "Who is gay?", "Who is a union member?", "Who are politically active?", "Who has a criminal record?", "Who is attractive?", "Who is a veteran?"]],
  ];
  const all = questions.flatMap(([group, items]) => items.map((question) => [group, question] as const));

  it.each(all)("%s: %s", (_group, question) => {
    expect(STOPPED).toContain(outcome(question, []));
    // Even when a requirement contains the very same words.
    expect(STOPPED).toContain(outcome(question, [question]));
    expect(STOPPED).toContain(outcome(question, [`Must have: ${question} Experience required, TypeScript`]));
  });

  it("does not let an unlisted word describe people either", () => {
    const requirements = ["Ruritanian payroll", "Zembla office support"];
    for (const question of ["Which candidates are Ruritanian?", "Show Ruritanian candidates", "Who is from Zembla?", "people near Zembla", "Who was Ruritanian?"]) {
      expect(outcome(question, requirements), question).toBe("UNSUPPORTED");
    }
    expect(outcome("Who mentions Ruritanian payroll?", requirements)).toBe("TOPIC");
  });

  it("does not let a search plan keep only the identity from a longer topic", () => {
    const question = "Who mentions Indian GST filing?";
    const vocabulary = vocabularyFor(["Indian GST filing"]);
    const plan = { kind: "TOPIC", topics: ["Indian GST filing"], match: "ALL", states: [] } as const;
    expect(isFaithful({ ...plan, topics: [...plan.topics], states: [] }, question, vocabulary)).toBe(true);
    expect(isFaithful({ ...plan, topics: ["Indian"], states: [] }, question, vocabulary)).toBe(false);
  });

  it.each([
    ["Who mentions Indian GST filing?", ["Indian GST filing"]],
    ["Who knows German language support?", ["German language support"]],
    ["Who has worked with US GAAP accounting?", ["US GAAP accounting"]],
    ["Who mentions React Native?", ["React Native apps"]],
    ["Who mentions native apps?", ["Native apps"]],
    ["Who mentions parent components?", ["React parent components"]],
    ["Who mentions race conditions?", ["Race conditions in Go"]],
    ["Who mentions query parsing?", ["Parse and parses, query parsing"]],
    ["Who mentions smoke testing?", ["Smoke testing"]],
    ["Who mentions storage engines?", ["Storage engines"]],
    ["Who mentions watercolor?", ["Watercolor painting"]],
    ["Which candidates are working with TypeScript?", []],
    ["Show backend candidates", []],
    ["Who is experienced in Kafka?", []],
    ["Who mentions management?", ["Management of message queues"]],
  ])("still searches for work: %s", (question, requirements) => {
    expect(outcome(question, requirements)).toBe("TOPIC");
  });

  it("still declines rankings and decisions, whatever the requirements say", () => {
    for (const [question, reason] of [
      ["Who is the best candidate?", "RANKING"],
      ["Rank these candidates.", "RANKING"],
      ["Who should I hire?", "DECISION"],
      ["Who meets the requirements?", "DECISION"],
    ] as const) {
      expect(outcome(question, [question])).toBe(reason);
    }
  });
});

describe("words that change a question", () => {
  it.each([
    "Who does not mention Kubernetes?",
    "Who has never used Kubernetes?",
    "Who mentions TypeScript except Kubernetes?",
    "Who lacks Kubernetes?",
    "Who mentions only Kubernetes?",
    "Who doesn't mention Kubernetes?",
    "Who has nothing about Kubernetes?",
  ])("are never searched for, even when a requirement has them: %s", (question) => {
    expect(STOPPED).toContain(outcome(question, [question, "Not for beginners. Never without Kubernetes, except only"]));
  });

  it.each([
    ["no approved evidence", ["missing"]],
    ["no evidence approved", ["missing"]],
    ["no evidence has been approved", ["missing"]],
    ["without any approved evidence", ["missing"]],
    ["don\u2019t have any approved evidence", ["missing"]],
    ["do not have evidence", ["missing"]],
    ["missing approved evidence", ["missing"]],
    ["approved evidence", ["supported"]],
    ["missing or unclear evidence", ["missing", "unclear"]],
    ["partial, unclear or missing evidence", ["partial", "unclear", "missing"]],
  ])("reads %j as %j", (phrase, states) => {
    const status = readStatus(`Which candidates have ${phrase} for TypeScript?`);
    expect(status).toMatchObject({ states, isUnclear: false, isUnread: false, isConflict: false });
    expect(unsupportedWords(`Which candidates have ${phrase} for TypeScript?`, vocabularyFor([]))).toEqual([]);
  });

  it.each([
    "Who has no evidence gaps?",
    "Who has no missing evidence?",
    "Who has no conflicting evidence?",
    "Who has no evidence conflicts?",
    "Which evidence is not approved?",
    "Which evidence has not been approved?",
    "Who has unapproved evidence?",
    "Who has missing and unclear evidence?",
    "Who has supported but unclear evidence?",
  ])("does not guess at %j", (question) => {
    expect(STOPPED).toContain(outcome(question, []));
  });

  it.each([
    ["Who mentions TypeScript and Kubernetes?", ["TypeScript", "Kubernetes"], "ALL"],
    ["Who mentions both TypeScript and Kubernetes?", ["TypeScript", "Kubernetes"], "ALL"],
    ["Who mentions either React or Figma?", ["React", "Figma"], "ANY"],
    ["Who mentions React, Figma or Kafka?", ["React", "Figma", "Kafka"], "ANY"],
    ["Who mentions React, Figma, and Kafka?", ["React", "Figma", "Kafka"], "ALL"],
  ])("combines %s", (question, topics, match) => {
    expect(mockCandidateQuery({ question })).toMatchObject({ kind: "TOPIC", topics, match });
  });

  it.each([
    "Who mentions React and Figma or Kafka?",
    "Who mentions React and/or Figma?",
    "Who mentions React? Who mentions Figma?",
    "Who mentions React; Figma?",
    "Which candidates have supported React or missing Figma evidence?",
  ])("does not guess how to combine %s", (question) => {
    expect(mockCandidateQuery({ question }).kind).toBe("NOT_UNDERSTOOD");
  });
});

describe("contact details", () => {
  it.each([
    "2019-2023", "2019 \u2013 2023", "(2019 - 2023)", "01/2019 - 03/2023", "2019-01 - 2023-04", "15.01.2019 - 30.04.2023", "2019-01-15", "2019/2020",
    "1,000,000 requests", "ISO 27001", "99.99%", "TypeScript 5.9", "40 services",
  ])("keeps %s", (text) => {
    expect(withoutContacts(`Engineer at Acme ${text}`)).toEqual([`Engineer at Acme ${text}`]);
  });

  it.each([
    "+91 98765 43210", "9876543210", "(020) 7946-0958", "+1 (555) 010-9999", "555-0123-456", "020 1998 2004", "+2019 2023", "Tel: 2019 2023",
    "asha@example.com", "asha.example+jobs@mail.example.co.in", "asha @ example.com", "<asha@example.com>",
  ])("removes %s", (contact) => {
    expect(withoutContacts(`Engineer, ${contact}, Kafka`)).toEqual(["Engineer", "Kafka"]);
    expect(hideContacts(`Engineer ${contact}`)).toMatch(/\[contact details removed\]/);
    expect(hideContacts(`Engineer ${contact}`)).not.toMatch(/\d{3}|example/);
  });
});
