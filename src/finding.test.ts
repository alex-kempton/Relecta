import { expect, test } from "vitest";
import type { Source } from "./api";
import { writeLink } from "./links";
import { around, find, fold, shownText } from "./finding";

const look = (text: string, query: string) =>
  find(text, fold(text), fold(query).text.trim()).map((h) => text.slice(h.start, h.end));

test("capitals, accents, quotes and line breaks don't matter", () => {
  expect(look("I never\n felt SAFE. Never felt safe", "never  felt safe")).toEqual(["never\n felt SAFE", "Never felt safe"]);
  expect(look("Café, cafe\u0301 and CAFE", "cafe")).toEqual(["Café".slice(0, 4), "cafe\u0301", "CAFE"]);
  expect(look("I don’t know", "don't")).toEqual(["don’t"]);
  expect(look("😀 trust 😀", "trust 😀")).toEqual(["trust 😀"]);
  expect(look("anything", "")).toEqual([]);
});

test("words aren't found across a space", () => {
  expect(look("the art of his heart", "tof")).toEqual([]);
  expect(look("a clinic exam", "nice")).toEqual([]);
});

const A = "1".repeat(64);
const source = { id: A, title: "Interview 1", length: 100, pages: [0] } as Source;
const names = { codes: [], sources: [source], interpretations: [] };

test("interpretations are searched as they are shown", () => {
  const text = `See 😀 this:\n\n> never felt\n> safe\n> ${writeLink("Interview 1", { kind: "passage", id: A, start: 4, end: 9 })}\n\nLater ${writeLink("Hush", { kind: "interpretation", id: A })} on`;
  const { shown, stored } = shownText(text, names);
  const hit = (query: string) => {
    const [first] = find(shown, fold(shown), query);
    if (!first) return null;
    const { start, end } = stored(first);
    return text.slice(start, end);
  };
  // How links and quotes are stored isn't found, and neither is an old name.
  for (const query of ["relecta", "111", ">", "hush"]) expect(hit(query)).toBe(null);
  expect(hit("felt safe")).toBe("felt\n> safe");
  expect(hit("later")).toBe("Later");
  expect(hit("interview")).toBe(`[Interview 1](relecta:passage/${A}/4-9)`);
  expect(hit("see 😀")).toBe("See 😀");
  expect(shownText("", names).shown).toBe("\n");
});

test("what is around a hit is short, with whole words", () => {
  const text = `${"before ".repeat(20)}HERE${" after".repeat(30)}`;
  const [hit] = find(text, fold(text), "here");
  const { before, words, after } = around(text, hit!);
  expect(before).toMatch(/^…(before )+$/);
  expect(words).toBe("HERE");
  expect(after).toMatch(/^( after)+…$/);
  expect(around("Only this", { start: 0, end: 9 })).toEqual({ before: "", words: "Only this", after: "" });
});

test("places are right after characters that become shorter or longer", () => {
  const text = "a  b\u00adc İ ﬁ 😀😀 e\u0301e\u0301\n\n\nZebra ßen zebra";
  expect(look(text, "zebra")).toEqual(["Zebra", "zebra"]);
  expect(look(text, "bc")).toEqual(["b\u00adc"]);
  expect(look(text, "ee")).toEqual(["e\u0301e\u0301"]);
  expect(look(text, "ßen")).toEqual(["ßen"]);
});
