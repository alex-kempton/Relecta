import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { expect, test } from "vitest";
import { openPdf, readPdf } from "./pdf";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("../public/pdfjs/pdf.worker.mjs", import.meta.url).href;

/**
 * A page drawn with a font whose letters have numbers of their own: 1 is "r", 2 is "s",
 * 3 is "t", 4 is a letter that the font says nothing about, and 5 has a code of the font's own.
 */
async function read(drawn: string): Promise<string> {
  const stream = (text: string) => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>",
    stream(`BT /F 12 Tf 20 50 Td ${drawn} ET`),
    "<< /Type /Font /Subtype /Type0 /BaseFont /Made /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>",
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Made /DW 500 /FontDescriptor 8 0 R " +
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> >>",
    stream(
      "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapType 2 def\n" +
        "1 begincodespacerange <0000> <FFFF> endcodespacerange\n" +
        "4 beginbfchar <0001> <0072> <0002> <0073> <0003> <0074> <0005> <F001> endbfchar\nendcmap end end",
    ),
    "<< /Type /FontDescriptor /FontName /Made /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 " +
      "/Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>",
  ];
  let file = "%PDF-1.7\n";
  const at = objects.map((object, i) => {
    const start = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return start;
  });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const start of at) file += `${String(start).padStart(10, "0")} 00000 n \n`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`;
  const pdf = await openPdf(new TextEncoder().encode(file));
  const { pages, shown } = await readPdf(pdf);
  await pdf.loadingTask.destroy();
  // What is checked for names is what gets quoted.
  expect(shown[0]).toBe(pages[0]);
  return pages[0]!;
}

test("letters that are drawn as one are read", async () => {
  expect(await read("/Span << /ActualText (fi) >> BDC <0004> Tj EMC <000100020003> Tj")).toBe("first");
  expect(await read("<0001> Tj /Span << /ActualText <FEFF00660066> >> BDC <0004> Tj EMC <0003> Tj")).toBe("rfft");
  expect(await read("/Span << /ActualText (fi) >> BDC <0005> Tj EMC <000100020003> Tj")).toBe("first");
  // Also when it takes several pieces to draw them.
  expect(await read("/Span << /ActualText (fi) >> BDC <00040004> Tj EMC <000100020003> Tj")).toBe("first");
});

test("letters that the font explains are read as they are", async () => {
  expect(await read("/Span << /ActualText (no) >> BDC <00010002> Tj EMC <0003> Tj")).toBe("rst");
  expect(await read("/Span << /ActualText (fi) >> BDC <0001> Tj EMC <00020003> Tj")).toBe("rst");
  // Readable letters are never lost.
  expect(await read("/Span << /ActualText (fi) >> BDC <0004000100020003> Tj EMC")).toBe("first");
});
