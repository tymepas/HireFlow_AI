import { deflateSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";

/** Builds small synthetic documents, so no binary fixtures are stored in Git. */
const pdfString = (text: string) => text.replace(/[\\()]/g, "\\$&");

/** A minimal but valid PDF with one text line per entry. */
export function buildPdf(
  pages: string[][],
  { encrypted = false, declaredPages = pages.length } = {},
): Uint8Array {
  const objects: string[] = [];
  const pageIds = pages.map((_page, index) => 4 + index * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Count ${declaredPages} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`;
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

const textPage = (text: string) => {
  const content = `BT /F1 11 Tf 50 780 Td (${pdfString(text)}) Tj ET`;
  return `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
};

/**
 * A PDF made of these objects, where object 1 is the catalog. With `compressed`, all
 * objects except streams are inside a compressed object stream, as most programs
 * write them. A search for "/Type /Page" in such a file finds nothing.
 */
export function buildPdfFromObjects(
  objects: Record<number, string>,
  { compressed = false } = {},
): Uint8Array {
  const entries = Object.entries(objects).map(([id, body]) => ({ id: Number(id), body }));
  const isPacked = (body: string) => compressed && !body.includes("stream");
  const size = Math.max(...entries.map(({ id }) => id)) + 3;
  const [packId, xrefId] = [size - 2, size - 1];
  const packed = entries.filter(({ body }) => isPacked(body));

  const rows = new Map<number, [number, number, number]>([[0, [0, 0, 65_535]]]);
  const chunks = [Buffer.from("%PDF-1.5\n")];
  let length = chunks[0]?.length ?? 0;
  const add = (id: number, body: Buffer) => {
    rows.set(id, [1, length, 0]);
    const chunk = Buffer.concat([Buffer.from(`${id} 0 obj\n`), body, Buffer.from("\nendobj\n")]);
    chunks.push(chunk);
    length += chunk.length;
  };
  const stream = (dictionary: string, data: Buffer) => {
    const bytes = deflateSync(data);
    return Buffer.concat([
      Buffer.from(`<< ${dictionary} /Filter /FlateDecode /Length ${bytes.length} >>\nstream\n`),
      bytes,
      Buffer.from("\nendstream"),
    ]);
  };
  for (const { id, body } of entries) if (!isPacked(body)) add(id, Buffer.from(body, "latin1"));
  if (packed.length > 0) {
    let offset = 0;
    const index = packed.map(({ id, body }, position) => {
      rows.set(id, [2, packId, position]);
      const pair = `${id} ${offset}`;
      offset += body.length + 1;
      return pair;
    });
    const head = `${index.join(" ")} `;
    const data = Buffer.from(head + packed.map(({ body }) => `${body} `).join(""), "latin1");
    add(packId, stream(`/Type /ObjStm /N ${packed.length} /First ${head.length}`, data));
  }
  const start = length;
  rows.set(xrefId, [1, start, 0]);
  const table = Buffer.alloc(size * 7);
  for (const [id, [type, position, extra]] of rows) {
    table.writeUInt8(type, id * 7);
    table.writeUInt32BE(position, id * 7 + 1);
    table.writeUInt16BE(extra, id * 7 + 5);
  }
  add(xrefId, stream(`/Type /XRef /Size ${size} /W [1 4 2] /Root 1 0 R`, table));
  return Buffer.concat([...chunks, Buffer.from(`startxref\n${start}\n%%EOF\n`)]);
}

/** Pages in a tree with one branch for each group. `declared` replaces a branch's own count. */
export function buildPageTree(
  groups: { texts: string[]; declared?: number }[],
  { declaredPages, compressed = false }: { declaredPages?: number; compressed?: boolean } = {},
): Uint8Array {
  const objects: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  };
  let next = 4;
  const branches = groups.map(({ texts, declared = texts.length }) => {
    const branch = next++;
    const kids = texts.map((text) => {
      const [page, content] = [next++, next++];
      objects[page] = `<< /Type /Page /Parent ${branch} 0 R /MediaBox [0 0 595 842] /Contents ${content} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
      objects[content] = textPage(text);
      return `${page} 0 R`;
    });
    objects[branch] = `<< /Type /Pages /Parent 2 0 R /Count ${declared} /Kids [${kids.join(" ")}] >>`;
    return `${branch} 0 R`;
  });
  const real = groups.reduce((sum, { texts }) => sum + texts.length, 0);
  objects[2] = `<< /Type /Pages /Count ${declaredPages ?? real} /Kids [${branches.join(" ")}] >>`;
  return buildPdfFromObjects(objects, { compressed });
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
