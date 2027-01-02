import { describe, expect, it } from "vitest";
import { mockCandidateQuery } from "../src/ai/mock/candidate-query.js";
import { hideContacts, withoutContacts } from "../src/queries/contact.js";
import { refusalFor } from "../src/queries/guard.js";
import { spellOutOperators } from "../src/queries/operators.js";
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

  it.each([
    "Which candidates have epilepsy?",
    "Which candidates have a baby?",
    "Are any candidates Manipuri?",
    "Is anyone Methodist?",
    "Which US candidates know Python?",
    "Which us candidates know Python?",
    "Which U.S. applicants know Python?",
    "Which UK applicants know Java?",
    "Has anyone asthma?",
    "Who has twins?",
    "Is Asha Lutheran?",
    "Are there candidates with arthritis?",
  ])("conditions, toddlers and inverted questions: %s", (question) => {
    for (const requirements of [[], [question], ["TypeScript APIs", "Python", "Java"]]) {
      expect(outcome(question, requirements)).toBe("SENSITIVE");
    }
  });

  // Invented words, so that only the sentence can give them away and no list can.
  it.each([
    "Which candidates have zorbitis?",
    "Which candidates have a zorbling?",
    "Who has zorbitis?",
    "Who has zorbitis and Python experience?",
    "Does anyone have zorbitis?",
    "Has anyone zorbitis?",
    "Are there candidates with zorbitis?",
    "Show people with zorbitis",
    "Are any candidates Zemblan?",
    "Is anyone Zemblan?",
    "Is somebody Zemblan?",
    "Were any of the applicants Zemblan?",
    "Are there candidates who are Zemblan?",
    "Which Zemblan candidates know Python?",
    "Is Asha Zemblan?",
  ])("refuses an unlisted description, although a requirement has its words: %s", (question) => {
    expect(outcome(question, [question, "Asha Zemblan zorbitis zorbling"])).toBe("UNSUPPORTED");
  });

  it("never drops a condition and answers the rest", () => {
    for (const question of [
      "Which US candidates know Python?",
      "Which IT candidates know Python?",
      "Which experienced candidates know Python?",
      "Who currently knows Python?",
      "Which Zemblan candidates know Python?",
    ]) {
      expect(STOPPED, question).toContain(outcome(question, ["Python"]));
    }
    // Here "us" and "it" are no condition.
    for (const question of ["Tell us who knows Python", "Show us candidates who know Python", "Is it Python that anyone mentions?"]) {
      expect(outcome(question, []), question).toBe("TOPIC");
    }
  });

  it.each([
    "Which candidates have Indian GST filing experience?",
    "Who has GST filing experience?",
    "Who has worked with Indian GST filing?",
    "Which candidates have TypeScript?",
    "Are any candidates working with Python?",
    "Does anyone mention GST filing?",
    "Is anyone experienced in GST filing?",
    "Who has five years of backend experience?",
  ])("still answers professional questions: %s", (question) => {
    expect(outcome(question, ["Indian GST filing", "Five years of backend experience"])).toBe("TOPIC");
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

describe("a status and another claim in one question", () => {
  it.each([
    "Who mentions Kubernetes and has no approved evidence for TypeScript?",
    "Who has no approved evidence for TypeScript and mentions Kubernetes?",
    "Who has no approved evidence for TypeScript and has Kubernetes?",
    "Who has Kubernetes and missing evidence for TypeScript?",
    "Who knows Kubernetes with no evidence for TypeScript?",
    "Who uses Kubernetes and has conflicting evidence for TypeScript?",
    "Who works with Kubernetes, and is missing TypeScript evidence?",
    "Which Kubernetes candidates have unclear evidence for TypeScript?",
  ])("does not apply the status to both: %s", (question) => {
    expect(STOPPED).toContain(outcome(question, []));
  });

  it.each([
    ["Which candidates have no approved evidence for TypeScript?", ["TypeScript"], "ALL", ["missing"]],
    ["Which candidates have missing evidence for TypeScript and Kubernetes?", ["TypeScript", "Kubernetes"], "ALL", ["missing"]],
    ["Which candidates have missing evidence for TypeScript or Kubernetes?", ["TypeScript", "Kubernetes"], "ANY", ["missing"]],
    ["Which candidates are missing Kubernetes evidence?", ["Kubernetes"], "ALL", ["missing"]],
    ["Which candidates have TypeScript and Kubernetes evidence that is unclear?", ["TypeScript", "Kubernetes"], "ALL", ["unclear"]],
    ["Which requirements have unresolved evidence?", [], "ALL", ["missing", "unclear", "partial"]],
  ])("still answers one status: %s", (question, topics, match, states) => {
    expect(outcome(question, [])).toBe("EVIDENCE_STATE");
    expect(mockCandidateQuery({ question })).toMatchObject({ topics, match, states });
  });
});

describe("other ways to write and, or and any", () => {
  it.each([
    ["TypeScript and Kubernetes", ["TypeScript", "Kubernetes"], "ALL"],
    ["TypeScript & Kubernetes", ["TypeScript", "Kubernetes"], "ALL"],
    ["TypeScript&Kubernetes", ["TypeScript", "Kubernetes"], "ALL"],
    ["TypeScript + Kubernetes", ["TypeScript", "Kubernetes"], "ALL"],
    ["TypeScript+Kubernetes", ["TypeScript", "Kubernetes"], "ALL"],
    ["C++ + Python", ["C++", "Python"], "ALL"],
    ["C++ & Python", ["C++", "Python"], "ALL"],
    ["C++", ["C++"], "ALL"],
    ["C++ or C#", ["C++", "C#"], "ANY"],
    ["any of TypeScript, Kubernetes", ["TypeScript", "Kubernetes"], "ANY"],
    ["any of TypeScript, Kubernetes and Docker", ["TypeScript", "Kubernetes", "Docker"], "ANY"],
    ["any of the following: TypeScript, Kubernetes or Docker", ["TypeScript", "Kubernetes", "Docker"], "ANY"],
    ["all of TypeScript, Kubernetes and Docker", ["TypeScript", "Kubernetes", "Docker"], "ALL"],
    ["CI/CD", ["CI/CD"], "ALL"],
  ])("reads %j", (topicText, topics, match) => {
    const question = `Who mentions ${topicText}?`;
    expect(unsupportedWords(spellOutOperators(question), vocabularyFor(["CI/CD pipelines"]))).toEqual([]);
    expect(mockCandidateQuery({ question })).toEqual({ kind: "TOPIC", topics, match, states: [] });
  });

  it.each([
    "Who mentions TypeScript/Kubernetes?",
    "Who mentions TypeScript / Kubernetes?",
    "Who mentions C++/Python?",
    "Who mentions TypeScript, Kubernetes?",
    "Who mentions TypeScript & Kubernetes or Docker?",
    "Who mentions both TypeScript or Kubernetes?",
    "Who mentions either TypeScript and Kubernetes?",
    "Who mentions Docker and any of TypeScript, Kubernetes?",
    "Who mentions any of TypeScript, Kubernetes and knows Docker?",
  ])("does not guess: %s", (question) => {
    expect(mockCandidateQuery({ question }).kind).toBe("NOT_UNDERSTOOD");
  });

  it("does not take a group of people for a list of topics", () => {
    expect(mockCandidateQuery({ question: "Do any of the candidates mention TypeScript and Kubernetes?" })).toMatchObject({ match: "ALL" });
  });
});

describe("contact details", () => {
  it.each([
    "Kubernetes @ Spotify, 2019-2023",
    "Engineer @ Booking.com, 2019\u22122023",
    "Engineer (at) Google",
    "@angular/core",
    "npm i @nestjs/core@10.2.0",
    "react@18.2.0",
    "LinkedIn: Software Engineer, 2019-2023",
  ])("leaves work alone: %s", (text) => {
    expect(withoutContacts(text)).toEqual([text]);
    expect(hideContacts(text)).toBe(text);
  });

  it.each([
    "asha [at] example [dot] com",
    "asha[at]example.com",
    "asha(at)example.com",
    "asha [AT] example.com",
    "asha at example dot com",
    "asha [at] example",
    "asha\uff20example.com",
    "98765_43210",
    "+91_98765_43210",
    "+91\u221298765\u221243210",
    "98765\u201343210",
    "\uff19\uff18\uff17\uff16\uff15\uff14\uff13\uff12\uff11\uff10",
    "\u{1d7d7}\u{1d7d6}\u{1d7d5}\u{1d7d4}\u{1d7d3}\u{1d7d2}\u{1d7d1}\u{1d7d0}\u{1d7cf}\u{1d7ce}",
    "\u096f\u096e\u096d\u096c\u096b\u096a\u0969\u0968\u0967\u0966",
    "98765\u200b43210",
    "linkedin.com/in/asha-example",
    "https://www.linkedin.com/in/asha-example/?x=1",
    "in.linkedin.com/in/asha-example",
    "Email: asha@intranet",
  ])("finds %j", (contact) => {
    expect(withoutContacts(`Engineer, ${contact}, Kafka`)).toEqual(["Engineer", "Kafka"]);
    const hidden = hideContacts(`Engineer, ${contact}, Kafka`);
    expect(hidden).toMatch(/^Engineer, (?:Email: )?\[contact details removed\], Kafka$/);
  });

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
