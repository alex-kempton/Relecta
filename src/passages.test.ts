import { expect, test } from "vitest";
import { draggedPassage, dragPassage, PASSAGE } from "./passages";

test("what is dragged is what is dropped", () => {
  const data = new Map<string, string>();
  const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "" };
  const passage = { source: "a", start: 3, end: 9, quote: "I\nfelt" };
  dragPassage({ ...passage, coder: "Ana" } as never).onDragStart({ dataTransfer } as never);
  expect(draggedPassage(dataTransfer)).toEqual(passage);
  expect([...data.values()].join()).not.toContain("Ana");
});

test("takes only a passage from what is dropped", () => {
  const drop = (kind: string, text: string) => draggedPassage({ getData: (k) => (k === kind ? text : "") });
  const passage = { source: "a", start: 3, end: 9, quote: "I felt" };
  expect(drop(PASSAGE, JSON.stringify({ ...passage, more: 1 }))).toEqual(passage);
  expect(drop("text/plain", JSON.stringify(passage))).toBeNull();
  expect(drop(PASSAGE, "null")).toBeNull();
  expect(drop(PASSAGE, JSON.stringify({ ...passage, start: "3" }))).toBeNull();
});
