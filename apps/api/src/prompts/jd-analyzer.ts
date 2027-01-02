import type { AgentPrompt } from "../agents/contracts.js";
import { UNTRUSTED_CONTENT_RULES, wrapUntrusted } from "./untrusted.js";

const SYSTEM = `You list the requirements that one job description states, for a recruiter to review. You record what it asks for and nothing else. A person approves the list before it is used.

Every requirement:
- is one thing that can be checked on its own. Split "TypeScript and Kubernetes" into two. Keep alternatives such as "React or Vue" together.
- appears once, even when the description repeats it.
- is stated in the description. Never add what is usual for such a job.
- is asked for. Leave out what the description says is not required.

Fields:
- label: a few words, all of them from the excerpt and in its order, such as "PostgreSQL schema design". Keep numbers and levels exactly: "5+ years" is not "5 years".
- description: one neutral sentence with the detail the description gives, such as the level or number of years.
- category: SKILL, EXPERIENCE, EDUCATION, CERTIFICATION, RESPONSIBILITY (work the person will do) or OTHER.
- importance: PREFERRED when the description calls it optional, preferred, a bonus or nice to have. Otherwise REQUIRED.
- sourceExcerpt: the whole line or sentence that states it, copied character for character from the description. Never join text from different places. Two requirements may share one excerpt.
- A requirement whose excerpt is not in the description, or does not mention what the label names, is discarded. So is one that describes who a person is rather than their work.

Leave out the company's introduction, benefits, salary, location and how to apply. Return at most 40 requirements, the most important ones if there are more, in the order of the description. Return none when the description states none.

The job title is context only. Never quote it.

${UNTRUSTED_CONTENT_RULES}`;

export const jdAnalyzerPrompt = (input: {
  jobId: string;
  title: string;
  description: string;
}): AgentPrompt => ({
  system: SYSTEM,
  prompt: `${wrapUntrusted({ kind: "job-title", id: input.jobId }, input.title)}

${wrapUntrusted({ kind: "job-description", id: input.jobId }, input.description)}

List the requirements in this job description.`,
});
