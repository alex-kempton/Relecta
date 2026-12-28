import { expect, test } from "vitest";

// A Mac takes Search.tsx and search.ts for the same when one of them is imported.
test("no two files differ only in capital letters", () => {
  const names = Object.keys(import.meta.glob("./**/*.{ts,tsx,css}")).map((n) => n.replace(/\.\w+$/, ""));
  expect(names.length).toBeGreaterThan(20);
  const different = new Set(names);
  expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(different.size);
});
