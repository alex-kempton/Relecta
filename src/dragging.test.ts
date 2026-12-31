import { expect, test } from "vitest";
import { nearest, roomAround, type Box } from "./dragging";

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

test("lines share the empty space around them, up to the edges of the page", () => {
  const page = box(0, 0, 500, 700);
  const [first, second] = roomAround([box(50, 100, 400, 114), box(50, 120, 200, 134)], page);
  expect(first).toEqual({ left: 50, top: 100, right: 100, bottom: 3 });
  expect(second).toEqual({ left: 50, top: 3, right: 300, bottom: 566 });
  // Two pieces on one line.
  const [left, right] = roomAround([box(50, 100, 200, 114), box(210, 98, 400, 116)], page);
  expect([left!.right, right!.left]).toEqual([5, 5]);
});

test("the room of one line never covers another", () => {
  const page = box(0, 0, 500, 700);
  // A title, two columns whose lines aren't level, and a line that touches the next.
  const lines = [box(100, 40, 400, 60), box(30, 100, 230, 112), box(30, 112, 200, 124), box(30, 130, 235, 142), box(260, 106, 470, 118), box(260, 124, 450, 136), box(260, 142, 470, 154)];
  const wide = roomAround(lines, page).map((r, i) => {
    const b = lines[i]!;
    return box(b.left - r.left, b.top - r.top, b.right + r.right, b.bottom + r.bottom);
  });
  wide.forEach((a, i) =>
    wide.slice(i + 1).forEach((b) => {
      const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const along = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      expect(Math.min(across, along)).toBeLessThanOrEqual(0);
    }),
  );
});
