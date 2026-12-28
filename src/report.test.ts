import { expect, test } from "vitest";
import type { Snapshot } from "./api";
import { makeDocx } from "./docx";
import { writeLink } from "./links";
import { report } from "./report";

const id = (n: number) => String(n).repeat(64);
const [ANA, BEN, ONE, SECRET, TOP, SUB, INTERVIEW, FOLDER] = [1, 2, 3, 4, 5, 6, 7, 8].map(id) as [string, ...string[]] as string[];
const source = { id: INTERVIEW, title: "Interview 1", length: 99, pages: [0, 50] };
const snap = {
  name: "Trust & <care>",
  coders: [{ id: ANA, name: "Ana" }, { id: BEN, name: "Ben" }],
  sources: [source],
  folders: [{ id: FOLDER, name: "About trust", holds: "interpretations" }],
  interpretations: [
    { id: SECRET, title: "Doubts about Ben", text: "Too quick?\n", heads: {} },
    {
      id: ONE, title: "Being heard", folder: FOLDER, heads: {},
      text: `See ${writeLink("x", { kind: "interpretation", id: SECRET! })}.\n\n> I never felt safe\n> ${writeLink("x", { kind: "passage", id: INTERVIEW!, start: 60, end: 70 })}\n`,
    },
  ],
  private: [SECRET],
  evidence: [{ interpretation: ONE, source: INTERVIEW, coder: BEN, start: 2, end: 9, quote: "one nurse", bearing: "challenges", why: "A rule?" }],
  codes: [
    { id: TOP, name: "Safety", definition: "", parent: null },
    { id: SUB, name: "Barriers", definition: "Closed doors", parent: TOP },
  ],
  codings: [{ code: SUB, source: INTERVIEW, coder: ANA, start: 55, end: 60, quote: "closed\u0000 \ud800door" }],
  decisions: [],
  me: ANA,
} as unknown as Snapshot;
const words = (wanted: Parameters<typeof report>[1]) => report(snap, wanted, "today").map((p) => `${p.style}: ${p.text}`);

test("interpretations come with their passages, and private titles stay out", () => {
  const out = words({ interpretations: [ONE!], passages: true, codes: false });
  expect(out).toEqual([
    "Title: Trust & <care>",
    "Note: Exported from Relecta on today",
    "Heading1: Interpretations",
    "Heading2: Being heard",
    "Note: Folder: About trust",
    "Normal: See private interpretation.",
    "Quote: I never felt safe",
    "Citation: — Interview 1, p. 2",
    "Heading3: Passages",
    "Quote: one nurse",
    "Citation: — Interview 1, p. 1, added by Ben",
    "Normal: A rule?",
  ]);
  const both = words({ interpretations: [ONE!, SECRET!], passages: false, codes: false });
  expect(both).toContain("Normal: See Doubts about Ben.");
  // As in the list: what is in a folder comes first.
  expect(both.indexOf("Heading2: Being heard")).toBeLessThan(both.indexOf("Heading2: Doubts about Ben"));
});

test("codes come in tree order, with what was coded", () => {
  expect(words({ interpretations: [], passages: true, codes: true }).slice(2)).toEqual([
    "Heading1: Codes",
    "Heading2: Safety",
    "Heading2: Safety › Barriers",
    "Normal: Closed doors",
    "Quote: closed\u0000 \ud800door",
    "Citation: — Interview 1, p. 2, coded by Ana",
  ]);
});

test("the document is sound", () => {
  const bytes = makeDocx(report(snap, { interpretations: [ONE!], passages: true, codes: true }, "today"));
  const text = new TextDecoder().decode(bytes);
  expect(text.startsWith("PK\x03\x04")).toBe(true);
  expect(text).toContain("Trust &amp; &lt;care&gt;");
  expect(text).toContain("closed door");
});
