import { expect, test } from "vitest";
import { nearest, type Box } from "./dragging";

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });

test("beside or between lines, the nearest line is meant", () => {
  const lines = [box(50, 100, 400, 114), box(50, 120, 200, 134), box(50, 140, 400, 154)];
  expect(nearest(lines, 300, 107)).toBe(0);
  // Past the end of a short line, however close the long ones are.
  expect(nearest(lines, 390, 127)).toBe(1);
  expect(nearest(lines, 10, 127)).toBe(1);
  expect(nearest(lines, 60, 116)).toBe(0);
  expect(nearest(lines, 60, 118)).toBe(1);
  expect(nearest(lines, 60, 900)).toBe(2);
  expect(nearest([], 0, 0)).toBe(-1);
});

test("on a line of several pieces, the closest is meant, whatever their height", () => {
  const line = [box(50, 98, 70, 116), box(75, 100, 400, 114), box(50, 120, 400, 134)];
  // Just under the line, where the first piece reaches further down.
  expect(nearest(line, 200, 115)).toBe(1);
  expect(nearest(line, 73, 107)).toBe(1);
  expect(nearest(line, 71, 107)).toBe(0);
});

test("columns stay apart", () => {
  const columns = [box(50, 100, 200, 114), box(230, 101, 400, 115)];
  expect(nearest(columns, 210, 107)).toBe(0);
  expect(nearest(columns, 225, 107)).toBe(1);
});
