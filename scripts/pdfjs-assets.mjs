// Copy the files PDF.js loads at run time: character maps, fonts, decoders and its worker.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const from = "node_modules/pdfjs-dist";
rmSync("public/pdfjs", { recursive: true, force: true });
for (const dir of ["cmaps", "standard_fonts", "wasm"]) {
  cpSync(`${from}/${dir}`, `public/pdfjs/${dir}`, { recursive: true });
}

// A font can draw letters as one, such as "fi", without saying which letters they are. The page
// may then say it itself, as "ActualText", but PDF.js doesn't read that: "first" became "rst".
// Only letters the font doesn't explain are read this way. For the others, what the page says
// could differ from what it shows.
const changes = [
  [
    `    this.#glyphCache.set(charcode, glyph);
`,
    `    // Codes for private use mean nothing outside the font.
    glyph.unexplained = !this.toUnicode.has(charcode) || this.toUnicode instanceof IdentityToUnicodeMap ||
      /[\\p{Co}\\p{Cn}\\p{Cc}\\ufffd]/u.test(unicode);
    this.#glyphCache.set(charcode, glyph);
`,
  ],
  [
    `    let textMarkedContentLevel = null;
`,
    `    let textMarkedContentLevel = null;
    // For each part of the page we are in: the letters it says it shows, if any.
    const actualTexts = [];
    const readGlyph = glyph => {
      const actual = actualTexts.at(-1);
      if (!actual) {
        return glyph;
      }
      if (!glyph.unexplained) {
        if (!actual.used) {
          actualTexts[actualTexts.length - 1] = null;
        }
        return glyph;
      }
      const unicode = actual.used ? "" : actual.text;
      actual.used = true;
      return { width: glyph.width, vmetric: glyph.vmetric, isSpace: false, unicode, category: getCharUnicodeCategory(unicode) };
    };
`,
  ],
  [
    `        const glyph = glyphs[i];
        const {
          category
        } = glyph;
`,
    `        const glyph = readGlyph(glyphs[i]);
        const {
          category
        } = glyph;
`,
  ],
  [
    `          case OPS.beginMarkedContent:
            flushTextContentItem();
`,
    `          case OPS.beginMarkedContent:
            flushTextContentItem();
            actualTexts.push(null);
`,
  ],
  [
    `          case OPS.beginMarkedContentProps:
            flushTextContentItem();
`,
    `          case OPS.beginMarkedContentProps:
            flushTextContentItem();
            {
              const said = args[1] instanceof Dict ? args[1].get("ActualText") : null;
              const text = typeof said === "string" ? stringToPDFString(said) : "";
              // Longer ones are for whole words or lines, not for letters drawn as one.
              actualTexts.push(text.trim() && text.length <= 8 ? { text, used: false } : null);
            }
`,
  ],
  [
    `          case OPS.endMarkedContent:
            flushTextContentItem();
`,
    `          case OPS.endMarkedContent:
            flushTextContentItem();
            actualTexts.pop();
`,
  ],
];
let worker = readFileSync(`${from}/legacy/build/pdf.worker.mjs`, "utf8");
for (const [old, changed] of changes) {
  if (worker.split(old).length !== 2) throw new Error(`PDF.js has changed. Check scripts/pdfjs-assets.mjs:\n${old}`);
  worker = worker.replace(old, () => changed);
}
// Its licence asks to say that it was changed.
writeFileSync("public/pdfjs/pdf.worker.mjs", `/* Changed for Relecta by scripts/pdfjs-assets.mjs. */\n${worker}`);
