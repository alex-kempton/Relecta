import { expect, test } from "vitest";
import { bars, names, whoseNews } from "./news";

test("names are listed, but never too many", () => {
  expect(names(["Ben"])).toBe("Ben");
  expect(names(["Ben", "Cy"])).toBe("Ben and Cy");
  expect(names(["Ben", "Cy", "Dee"])).toBe("Ben, Cy and Dee");
  expect(names(["Ben", "Cy", "Dee", "Eve"])).toBe("Ben, Cy and 2 others");
});

test("each thing says whose news it has", () => {
  const item = { kind: "code" as const, id: "a", name: "A", what: "added", gone: false, start: null };
  const from = (name: string, ids: string[]) => ({
    person: name, name, at: "", messages: [], joined: false, items: ids.map((id) => ({ ...item, id })),
  });
  const whose = whoseNews([from("Ben", ["a", "b"]), from("Cy", ["a"])]);
  expect([...whose]).toEqual([["a", "Ben and Cy"], ["b", "Ben"]]);
});

test("lines beside the page are joined where names would overlap", () => {
  const bar = (top: number, bottom: number, who: string) => ({ top, bottom, who: [who] });
  expect(bars([bar(50, 60, "Ben"), bar(0, 30, "Ben"), bar(20, 40, "Cy")], 5)).toEqual([
    { top: 0, bottom: 40, who: ["Ben", "Cy"] },
    { top: 50, bottom: 60, who: ["Ben"] },
  ]);
  // The name of a low one needs room too.
  expect(bars([bar(0, 2, "Ben"), bar(3, 9, "Ben")], 5)).toHaveLength(1);
});
