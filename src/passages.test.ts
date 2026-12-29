import { expect, test } from "vitest";
import { draggedPassage, PASSAGE } from "./passages";

test("takes only a passage from what is dropped", () => {
  const drop = (kind: string, text: string) => draggedPassage({ getData: (k) => (k === kind ? text : "") });
  const passage = { source: "a", start: 3, end: 9, quote: "I felt" };
  expect(drop(PASSAGE, JSON.stringify({ ...passage, more: 1 }))).toEqual(passage);
  expect(drop("text/plain", JSON.stringify(passage))).toBeNull();
  expect(drop(PASSAGE, "null")).toBeNull();
  expect(drop(PASSAGE, JSON.stringify({ ...passage, start: "3" }))).toBeNull();
});
