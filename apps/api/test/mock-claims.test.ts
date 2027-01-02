import { evidenceClaimProblem, type EvidenceState } from "@hireflow/shared";
import { fixtureIds } from "@hireflow/shared/fixtures";
import { describe, expect, it } from "vitest";
import { evidenceMappingAgent, ResumeExtractionSchema } from "../src/agents/contracts.js";
import { mockEvidenceMapping } from "../src/ai/mock/evidence-mapping.js";
import { mockResumeIntelligence } from "../src/ai/mock/resume-intelligence.js";
import { findPassage } from "../src/documents/locate.js";
import { verifySuggestions } from "../src/services/evidence-mapping.service.js";
import { groundExtraction } from "../src/services/resume-processing.service.js";
import type { ResumeSource } from "../src/services/source-verification.service.js";

/** What the mock agents claim for a resume, checked the way the API checks it. */
const sourceOf = (text: string): ResumeSource => ({ id: fixtureIds.resume, text, mimeType: "text/plain" });
const profileOf = (text: string) => {
  const extraction = ResumeExtractionSchema.parse(mockResumeIntelligence({ document: { text } }));
  return groundExtraction(extraction, sourceOf(text)).profile;
};
const skillsIn = (text: string) => profileOf(text).skills.map((skill) => skill.name);
const evidenceFor = (label: string, text: string) => {
  const { suggestions } = evidenceMappingAgent.output.parse(
    mockEvidenceMapping({
      requirements: [
        { id: fixtureIds.requirements.kubernetes, label, description: label, importance: "REQUIRED" },
      ],
      documents: [{ id: fixtureIds.resume, text }],
      notes: [],
      currentEvidence: [],
    }),
  );
  const { verified, discarded } = verifySuggestions(
    suggestions,
    new Set([fixtureIds.requirements.kubernetes]),
    [sourceOf(text)],
    [],
  );
  expect(discarded).toBe(0);
  for (const suggestion of verified) expect(evidenceClaimProblem(suggestion)).toBeNull();
  return verified[0];
};
const stateOf = (label: string, text: string): EvidenceState => evidenceFor(label, text)?.state ?? "missing";

const resume = (line: string) => `Asha Example\n\nSummary\n${line}`;

describe("what a sentence says about a skill", () => {
  it.each([
    "Ran Kubernetes in production.",
    "Operated Kubernetes clusters with no downtime.",
    "Migrated 40 services to Kubernetes without any downtime.",
    "Used not only Docker but also Kubernetes.",
    "No Terraform experience, but strong Kubernetes.",
    "Strong Kubernetes, no Terraform.",
    "Not an expert in Docker, but ran Kubernetes daily.",
    "No Docker, built Kubernetes operators.",
    "Built machine learning pipelines on Kubernetes.",
    "Python (basic), Kubernetes (5 years)",
    "Docker: none, Kubernetes: expert",
    "Engineer at Example Limited, ran Kubernetes.",
    "Never used Docker. Ran Kubernetes for two years.",
    "Helped onboard new members, deployed Kubernetes clusters.",
    "Kubernetes, scikit-learn, Python",
    "Reduced Kubernetes costs with no loss of performance.",
    "Ran Kubernetes with zero downtime.",
    "Docker, Kubernetes, Terraform (no Ansible)",
    "Kubernetes administrator, no longer on call",
    "Wrote a Kubernetes course for new engineers.",
  ])("experience: %s", (line) => {
    expect(skillsIn(resume(line))).toContain("Kubernetes");
    expect(stateOf("Kubernetes", resume(line))).toBe("supported");
  });

  it.each([
    "No Kubernetes experience.",
    "No professional Kubernetes experience",
    "No experience with Docker, Terraform or Kubernetes.",
    "I have never used Kubernetes.",
    "I have not built, deployed or managed Kubernetes.",
    "I haven't worked with Kubernetes.",
    "I haven\u2019t worked with Kubernetes.",
    "Kubernetes: none",
    "Kubernetes - no experience",
    "Kubernetes (no experience)",
    "Kubernetes, never used in production",
    "Docker and Kubernetes never used",
    "Kubernetes was not part of my role.",
    "Kubernetes is not something I have used.",
    "My team ran Kubernetes, but I never did.",
    "Kubernetes was used by another team, not by me.",
    "Deployed services without Kubernetes.",
    "All of our tools except Kubernetes",
    "Used Docker Swarm instead of Kubernetes.",
    "Lacks Kubernetes experience",
    "Strong Python, no Kubernetes",
    "Not used: Docker, Kubernetes",
    "No experience learning Kubernetes",
    "No experience in Kubernetes or Terraform, but strong Docker",
    "Zero Kubernetes experience",
    "Little to no Kubernetes experience",
    "Not familiar with Kubernetes",
    "Unfamiliar with Kubernetes",
    "Have yet to work with Kubernetes",
    "No Docker/Kubernetes experience",
  ])("denial: %s", (line) => {
    expect(skillsIn(resume(line))).not.toContain("Kubernetes");
    const evidence = evidenceFor("Kubernetes", resume(line));
    expect(evidence).toMatchObject({ state: "unclear", hasConflict: false });
    expect(evidence?.summary).toBe("The documents say that the candidate has not done this.");
  });

  it.each([
    "Currently learning Kubernetes.",
    "Learning: Docker, Kubernetes",
    "Kubernetes (learning)",
    "Interested in Kubernetes",
    "Would like to learn Kubernetes",
    "Kubernetes is on my learning list",
    "Theoretical knowledge of Kubernetes",
    "Read about Kubernetes",
    "Attended a Kubernetes talk",
    "Looking for a role with Kubernetes",
    "Goal: become a Kubernetes expert",
    "Completed an online Kubernetes course",
    "Completed an online course in Docker and Kubernetes",
  ])("learning: %s", (line) => {
    expect(skillsIn(resume(line))).not.toContain("Kubernetes");
    expect(stateOf("Kubernetes", resume(line))).toBe("unclear");
  });

  // The profile lists these with their quote. The ledger does not count them as support.
  it.each([
    "Familiar with Kubernetes",
    "Basic Kubernetes",
    "Kubernetes (basic)",
    "Exposure to Docker and Kubernetes",
    "Assisted with Kubernetes upgrades.",
    "My Kubernetes experience is limited",
    "Hardly used Kubernetes",
  ])("limited experience: %s", (line) => {
    expect(skillsIn(resume(line))).toContain("Kubernetes");
    expect(stateOf("Kubernetes", resume(line))).toBe("unclear");
  });

  it("reads a sentence that a PDF breaks over two lines", () => {
    const split = resume("Backend engineer who has worked with Docker but has no experience\nwith Kubernetes.");
    expect(skillsIn(split)).toEqual(["Docker"]);
    const denial = evidenceFor("Kubernetes", split);
    expect(denial?.state).toBe("unclear");
    // The quote shows the whole denial, not only the second half of it.
    expect(denial?.sources[0]?.passage).toContain("has no experience with Kubernetes.");
  });

  it.each([
    "Kubernetes: 0 years",
    "0 years of Kubernetes experience",
    "Kubernetes: 0 yrs",
    "Kubernetes: 0+ years",
    "Kubernetes: zero years",
    "Kubernetes: 0",
    "Kubernetes: 0/5",
    "Kubernetes | 0 years",
    "Kubernetes: N/A",
    "Kubernetes: n.a.",
    "Kubernetes: not applicable",
    "Kubernetes (N/A), Docker (5 years)",
    "No experience with:\n- Kubernetes\n- Terraform",
    "No hands-on experience with the following tools:\n- Terraform\n- Kubernetes",
    "Skills I do not have:\n- Kubernetes",
    "Skills I don\u2019t have:\n\u2022 Docker\n\u2022 Kubernetes",
    "Tools I have never used:\nTerraform\nKubernetes",
    "Skills I lack:\n- Kubernetes",
  ])("nothing, in numbers or as a list: %j", (text) => {
    for (const document of [resume(text), `Asha Example\n\nSkills\n${text}`]) {
      const skills = skillsIn(document);
      expect(skills).not.toContain("Kubernetes");
      expect(skills).not.toContain("Terraform");
      const denial = evidenceFor("Kubernetes", document);
      expect(denial).toMatchObject({ state: "unclear", hasConflict: false });
      expect(denial?.summary).toBe("The documents say that the candidate has not done this.");
      // The quote includes the title of the list, because the item alone says the opposite.
      expect(denial?.sources[0]?.passage).toMatch(/\b0|zero|n\/a|n\.a|not|no |never|lack|don/i);
    }
  });

  it.each([
    ["Kubernetes: 10 years", ["Kubernetes"]],
    ["Kubernetes: 5.0 years", ["Kubernetes"]],
    ["Kubernetes: 0.5 years", ["Kubernetes"]],
    ["Docker: 0 years, Kubernetes: 5 years", ["Kubernetes"]],
    ["Docker: N/A, Kubernetes: 5 years", ["Kubernetes"]],
    ["Ran Kubernetes with zero downtime.", ["Kubernetes"]],
    ["Ran Kubernetes with 0 incidents in 3 years.", ["Kubernetes"]],
    ["Scaled Kubernetes from 0 to 200 nodes.", ["Kubernetes"]],
    ["Never missed an SLA running Kubernetes clusters.", ["Kubernetes"]],
    ["Built with no outside help:\n- Kubernetes platform", ["Kubernetes"]],
  ])("real experience beside a zero or a title: %j", (text, skills) => {
    expect(skillsIn(resume(text))).toEqual(skills);
    expect(stateOf("Kubernetes", resume(text))).toBe("supported");
  });

  it("ends a list of missing skills where the list ends", () => {
    const list = "Skills I do not have:\n- Kubernetes\n- Terraform";
    for (const rest of [
      "\n\nExperience\nBuilt APIs in Python.",
      "\n\nExperience\n- Built APIs in Python.",
      "\nBuilt APIs in Python.",
      "\n- Built APIs in Python.",
      "\nSkills I have:\n- Python",
    ]) {
      expect(skillsIn(`Skills\n${list}${rest}`), rest).toEqual(["Python"]);
    }
    // Word documents lose their bullets.
    expect(skillsIn("Skills\nNo experience with:\nKubernetes\nTerraform\nExperience\nBuilt APIs in Python.")).toEqual(["Python"]);
  });

  it.each(["No", "Not used", "No experience", "n.a", "N/A"])(
    "ends an answered entry at its line: Docker: %s",
    (answer) => {
      const text = `Asha Example\n\nSkills\nDocker: ${answer}\nKubernetes: 5 years`;
      for (const document of [text, text.replace("Docker", "- Docker").replace("Kubernetes", "- Kubernetes")]) {
        expect(skillsIn(document)).toEqual(["Kubernetes"]);
        expect(evidenceFor("Kubernetes", document)).toMatchObject({
          state: "supported",
          hasConflict: false,
          sources: [{ passage: "Kubernetes: 5 years" }],
        });
        expect(evidenceFor("Docker", document)).toMatchObject({
          state: "unclear",
          summary: "The documents say that the candidate has not done this.",
          sources: [{ passage: `Docker: ${answer}` }],
        });
      }
    },
  );

  it.each([
    "Has no experience as a\nKubernetes engineer.",
    "No experience with Docker and/or\nKubernetes.",
    "Strong backend engineer, but has no\nKubernetes experience.",
    "Cloud: no experience with\nKubernetes.",
    "Has not used\nKubernetes.",
    "Hosting: without\nKubernetes.",
  ])("still reads an unfinished sentence on to the next line: %j", (text) => {
    expect(skillsIn(resume(text))).toEqual([]);
    expect(stateOf("Kubernetes", resume(text))).toBe("unclear");
  });

  it("does not let one bullet change the next", () => {
    expect(skillsIn("Experience\n- No experience with\n- Kubernetes in production")).toEqual(["Kubernetes"]);
  });
});

describe("evidence for a requirement", () => {
  it("reports a conflict when one passage claims what another denies", () => {
    const evidence = evidenceFor(
      "Kubernetes operations",
      "Experience\nOperated Kubernetes in production.\n\nSkills\nDocker. No Kubernetes experience.",
    );
    expect(evidence).toMatchObject({ state: "unclear", hasConflict: true });
    expect(evidence?.sources.map((source) => source.passage)).toEqual([
      "Operated Kubernetes in production.",
      "Docker. No Kubernetes experience.",
    ]);
  });

  it("does not support a tool with general words from its requirement", () => {
    const text = resume("Operated a warehouse and designed services for customers.");
    for (const label of ["Kubernetes operations", "Spring services", "PostgreSQL schema design"]) {
      expect(stateOf(label, text)).toBe("missing");
    }
  });

  it("keeps the denied part out of a requirement with two tools", () => {
    const text = resume("Built APIs in Python. No Kafka experience.");
    expect(evidenceFor("Python and Kafka", text)).toMatchObject({
      state: "partial",
      summary: "The documents cover part of this. Not shown: kafka.",
    });
    expect(stateOf("Python or Kafka", text)).toBe("supported");
  });

  it("does not count years that the resume denies", () => {
    expect(stateOf("Five years of backend experience", resume("I do not have 5 years of experience."))).toBe("missing");
    expect(stateOf("Five years of backend experience", resume("I have 5 years of experience."))).toBe("supported");
  });

  it("cites repeated lines once", () => {
    const text = "Skills\nKubernetes\n\nProjects\nKubernetes\nKUBERNETES";
    expect(evidenceFor("Kubernetes", text)?.sources).toHaveLength(1);
  });
});

describe("tools that are also ordinary words", () => {
  it.each([
    "I excel at communication and go the extra mile.",
    "Excel at working with people. Go above and beyond.",
    "Graduated in Spring 2021.",
    "Returned to work in Spring.",
    "Ready to go live in spring, and to express ideas clearly.",
    "Express delivery driver. React quickly under pressure.",
    "Removed rust from ship hulls.",
    "Used Python, React quickly to incidents and Go live often",
  ])("not a tool: %s", (line) => {
    const found = skillsIn(`Summary\n${line}\n\nSkills\n${line}`);
    expect(found.filter((name) => name !== "Python")).toEqual([]);
    for (const label of ["Excel reporting", "Spring services", "Go services", "Rust", "React", "Express"]) {
      expect(stateOf(label, resume(line))).toBe("missing");
    }
  });

  it.each([
    ["Built billing services in Go.", ["Go"]],
    ["Wrote Go microservices and Spring Boot APIs.", ["Go", "Spring"]],
    ["Built reports in Excel for the finance team.", ["Excel"]],
    ["Automated Microsoft Excel with VBA.", ["Excel"]],
    ["Maintained Excel macros.", ["Excel"]],
    ["Java, Spring, Go and Rust", ["Java", "Go", "Rust", "Spring"]],
    ["Built dashboards using React and TypeScript.", ["TypeScript", "React"]],
    ["Node.js/Express services with PostgreSQL.", ["PostgreSQL", "Node.js", "Express"]],
    ["Built React components and Express.js middleware.", ["React", "Express"]],
  ])("a tool: %s", (line, expected) => {
    expect(skillsIn(resume(line))).toEqual(expected);
  });

  it("accepts a plain list in a skills section, and still reads its denials", () => {
    expect(skillsIn("Skills\nLanguages: go, rust (basic), Java\nExcel\nSpring")).toEqual([
      "Java", "Go", "Rust", "Spring", "Excel",
    ]);
    expect(skillsIn("Skills\nJava, no Spring, Excel (none)")).toEqual(["Java"]);
  });
});

describe("long resumes", () => {
  const sentence = (i: number) => `Designed payment service number ${i} in TypeScript and ran it in production.`;
  const paragraph = (count: number) => Array.from({ length: count }, (_, i) => sentence(i)).join(" ");

  /** Every entry must be valid, and every quote must really be in the resume. */
  const check = (text: string) => {
    const extraction = ResumeExtractionSchema.parse(mockResumeIntelligence({ document: { text } }));
    const entries = [
      ...(extraction.summary ? [extraction.summary] : []),
      ...extraction.skills,
      ...extraction.experience,
      ...extraction.projects,
      ...extraction.education,
      ...extraction.certifications,
    ];
    for (const { quotes } of entries) {
      for (const quote of quotes) expect(findPassage(text, quote)).not.toBeNull();
    }
    return extraction;
  };

  it("shortens a long role description and a long summary", () => {
    const text = `Asha Example\n\nSummary\n${paragraph(60)}\n\nExperience\nEngineer, Example Ltd (Jan 2020 - Present)\n${Array.from({ length: 90 }, (_, i) => `- ${sentence(i)}`).join("\n")}`;
    const { summary, experience } = check(text);
    expect(summary?.text.length).toBeGreaterThan(900);
    expect(summary?.text.endsWith("\u2026")).toBe(true);
    // Nothing is shown that is not quoted.
    expect(summary?.text.slice(0, -1)).toBe(summary?.quotes[0]);
    expect(experience[0]?.summary?.length).toBeGreaterThan(3_900);
    expect(experience[0]?.summary?.endsWith("\u2026")).toBe(true);
  });

  it("quotes the sentence that matters from a very long paragraph", () => {
    const text = `Experience\n${paragraph(40)} Operated Kubernetes for the whole company. ${paragraph(40)}`;
    expect(check(text).skills.find((skill) => skill.name === "Kubernetes")?.quotes).toEqual([
      "Operated Kubernetes for the whole company.",
    ]);
    expect(evidenceFor("Kubernetes operations", text)).toMatchObject({
      state: "supported",
      sources: [{ passage: "Operated Kubernetes for the whole company." }],
    });
  });

  it("stays valid for long names, many entries, lone bullets and text without spaces", () => {
    const long = "Very Long Name ".repeat(40).trim();
    const many = (line: (i: number) => string) => Array.from({ length: 50 }, (_, i) => line(i)).join("\n");
    const text = [
      "Experience", `${long}, ${long} (Jan 2020 - Present)`, "\u2022", many((i) => `Engineer ${i}, Example ${i} (Jan 2001 - Dec 2002)`),
      "Projects", "\u2022", `${long}: ${paragraph(60)}`, ": no name", many((i) => `Project ${i} - ${sentence(i)}`),
      "Education", "-", `${long}, ${long}`, many((i) => `Degree ${i}, School ${i}`),
      "Certifications", "\u2022", paragraph(30), many((i) => `Certificate ${i}`),
      "Skills", "\u2022", "x".repeat(5_000), `${"y".repeat(3_000)} Kubernetes`,
    ].join("\n");
    const result = check(text);
    expect(result.experience).toHaveLength(30);
    expect(result.projects).toHaveLength(30);
    expect(result.education).toHaveLength(15);
    expect(result.certifications).toHaveLength(30);
    expect(result.skills.map((skill) => skill.name)).toContain("Kubernetes");
  });

  it("reads the longest and most repetitive text quickly", () => {
    for (const unit of ["No Go, ", "learning ", "taking a ", "Java and Go ", "a.b@c", "not ", "( - : "]) {
      const text = `Skills\n${unit.repeat(Math.floor(59_000 / unit.length))}`;
      const startedAt = performance.now();
      check(text);
      evidenceFor("Go services", text);
      expect(performance.now() - startedAt, unit).toBeLessThan(5_000);
    }
    // Longer than all seven limits above together, so that they decide, and not Vitest's 5 seconds for the whole test.
  }, 40_000);
});
