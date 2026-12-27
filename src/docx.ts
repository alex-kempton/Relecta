// Writes Word documents. Only what Relecta needs: headings, paragraphs and quotes.
// Nothing about the computer or the user goes into the file besides these.

export type Style = "Title" | "Heading1" | "Heading2" | "Heading3" | "Normal" | "Quote" | "Citation" | "Note";
export interface Paragraph {
  style: Style;
  text: string;
}

const escaped = (s: string) =>
  s
    // XML can't hold these at all.
    .replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|\p{Cs}/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const WORD = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PART = "application/vnd.openxmlformats-officedocument.wordprocessingml";

function style(id: Style, name: string, paragraph: string, run: string, level?: number) {
  const outline = level === undefined ? "" : `<w:keepNext/>`;
  const depth = level === undefined ? "" : `<w:outlineLvl w:val="${level}"/>`;
  const normal = id === "Normal";
  return (
    `<w:style w:type="paragraph"${normal ? ' w:default="1"' : ""} w:styleId="${id}"><w:name w:val="${name}"/>` +
    `${normal ? "" : '<w:basedOn w:val="Normal"/>'}<w:qFormat/><w:pPr>${outline}${paragraph}${depth}</w:pPr><w:rPr>${run}</w:rPr></w:style>`
  );
}
const size = (points: number) => `<w:sz w:val="${points * 2}"/>`;
const space = (before: number, after: number) => `<w:spacing w:before="${before * 20}" w:after="${after * 20}"/>`;
const INDENT = '<w:ind w:left="567" w:right="567"/>';
const STYLES =
  `${HEAD}<w:styles ${WORD}>` +
  '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>' +
  style("Normal", "Normal", '<w:spacing w:after="160" w:line="300" w:lineRule="auto"/>', "") +
  style("Title", "Title", space(0, 6), size(24)) +
  style("Heading1", "heading 1", space(24, 8), `<w:b/>${size(17)}`, 0) +
  style("Heading2", "heading 2", space(18, 6), `<w:b/>${size(13)}`, 1) +
  style("Heading3", "heading 3", space(12, 4), `<w:i/>${size(11)}`, 2) +
  style("Quote", "Quote", `<w:keepNext/>${space(6, 2)}${INDENT}`, "") +
  style("Citation", "Citation", `${space(0, 8)}${INDENT}`, `<w:color w:val="5C6865"/>${size(9)}`) +
  style("Note", "Note", space(0, 8), `<w:color w:val="5C6865"/>${size(9)}`) +
  "</w:styles>";

export function makeDocx(paragraphs: Paragraph[]): Uint8Array {
  const body = paragraphs
    .map(
      ({ style, text }) =>
        `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>` +
        text
          .split("\n")
          .map((line, i) => `<w:r>${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${escaped(line)}</w:t></w:r>`)
          .join("") +
        "</w:p>",
    )
    .join("");
  return zip({
    "[Content_Types].xml":
      `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Override PartName="/word/document.xml" ContentType="${PART}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${PART}.styles+xml"/></Types>`,
    "_rels/.rels": `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    "word/styles.xml": STYLES,
    "word/document.xml":
      `${HEAD}<w:document ${WORD}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
      '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>',
  });
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = CRC[(crc ^ b) & 255]! ^ (crc >>> 8);
  return ~crc >>> 0;
}

/** A Word document is a zip file. This one isn't compressed, and has no real dates. */
function zip(files: Record<string, string>): Uint8Array {
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let at = 0;
  const numbers = (list: [value: number, bytes: 2 | 4][]) => {
    const out = new DataView(new ArrayBuffer(list.reduce((n, [, bytes]) => n + bytes, 0)));
    let i = 0;
    for (const [value, bytes] of list) {
      if (bytes === 2) out.setUint16(i, value, true);
      else out.setUint32(i, value, true);
      i += bytes;
    }
    return new Uint8Array(out.buffer);
  };
  for (const [name, text] of Object.entries(files)) {
    const [path, data] = [new TextEncoder().encode(name), new TextEncoder().encode(text)];
    // Version, flags, not compressed, midnight on 1 January 1980, and sizes.
    const about: [number, 2 | 4][] = [
      [20, 2], [0, 2], [0, 2], [0, 2], [0x21, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [path.length, 2], [0, 2],
    ];
    const local = [numbers([[0x04034b50, 4], ...about]), path, data];
    index.push(numbers([[0x02014b50, 4], [20, 2], ...about, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), path);
    parts.push(...local);
    at += local.reduce((n, p) => n + p.length, 0);
  }
  const count = Object.keys(files).length;
  const length = index.reduce((n, p) => n + p.length, 0);
  const end = numbers([[0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [length, 4], [at, 4], [0, 2]]);
  const all = [...parts, ...index, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of all) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}
