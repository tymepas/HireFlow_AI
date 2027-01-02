import { deflateSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";

/** Builds small synthetic documents, so no binary fixtures are stored in Git. */
const pdfString = (text: string) => text.replace(/[\\()]/g, "\\$&");

/** A minimal but valid PDF with one text line per entry. */
export function buildPdf(pages: string[][], { encrypted = false } = {}): Uint8Array {
  const objects: string[] = [];
  const pageIds = pages.map((_page, index) => 4 + index * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  pages.forEach((lines, index) => {
    const id = 4 + index * 2;
    const body = lines.map((line) => `(${pdfString(line)}) Tj T*`).join("\n");
    const content = lines.length > 0 ? `BT /F1 11 Tf 14 TL 50 780 Td\n${body}\nET` : "";
    objects[id] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${id + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
    objects[id + 1] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });
  if (encrypted) {
    const key = "00".repeat(32);
    objects.push(`<< /Filter /Standard /V 1 /R 2 /O <${key}> /U <${key}> /P -44 >>`);
  }

  let file = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, id) => {
    offsets[id] = file.length;
    file += `${id} 0 obj\n${body}\nendobj\n`;
  });
  const start = file.length;
  file += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    file += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  const security = encrypted
    ? ` /Encrypt ${objects.length - 1} 0 R /ID [<${"11".repeat(16)}> <${"11".repeat(16)}>]`
    : "";
  file += `trailer\n<< /Size ${objects.length} /Root 1 0 R${security} >>\nstartxref\n${start}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(file, "latin1"));
}

/** One page with this compressed content, so that a small file can hold a lot of it. */
export function buildCompressedPdf(content: string): Uint8Array {
  const stream = deflateSync(content, { level: 9 });
  const head = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [4 0 R] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 3 0 R >> >> >>",
  ].map((body, index) => `${index + 1} 0 obj\n${body}\nendobj\n`);
  // Without an xref table, the reader has to find the objects itself. That is allowed.
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n${head.join("")}5 0 obj\n<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`),
    stream,
    Buffer.from("\nendstream\nendobj\ntrailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF\n"),
  ]);
}

const xml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** A minimal but valid Word document with one paragraph per entry. */
export function buildDocx(paragraphs: string[], extra: Record<string, Uint8Array> = {}): Uint8Array {
  const body = paragraphs
    .map((text) => `<w:p><w:r><w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`)
    .join("");
  const part = (content: string) =>
    strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`);
  const parts = {
    "[Content_Types].xml": part(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    "_rels/.rels": part(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    "word/document.xml": part(
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
    ),
    ...extra,
  };
  // A fixed date, so that the same text always gives the same file.
  return zipSync(parts, { mtime: new Date(2027, 0, 2) });
}
