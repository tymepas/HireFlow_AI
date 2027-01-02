/* eslint-disable no-console -- a command-line tool */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { evaluationCases } from "../evaluation/cases.js";
import { buildDocx, buildPdf } from "../test/support/documents.js";

/** Writes the synthetic resumes to demo-resumes/, which Git ignores: npm run demo:resumes */
const folder = new URL("../../../demo-resumes/", import.meta.url);
mkdirSync(folder, { recursive: true });
const write = (name: string, bytes: Uint8Array) => {
  writeFileSync(new URL(name, folder), bytes);
  console.log(`  ${name}`);
};

console.log(`Synthetic resumes in ${fileURLToPath(folder)}`);
evaluationCases.forEach(({ name, pages }, index) => {
  const file = name.toLowerCase().replaceAll(" ", "-");
  const lines = pages.map((page) => page.split("\n"));
  // One of each format, then PDFs.
  if (index === 0) write(`${file}.txt`, new TextEncoder().encode(pages.join("\n")));
  else if (index === 2) write(`${file}.docx`, buildDocx(lines.flat()));
  else write(`${file}.pdf`, buildPdf(lines));
});
write("scan-without-text.pdf", buildPdf([[]]));
