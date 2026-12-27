import { beforeEach, expect, test, vi } from "vitest";
import { api } from "./api";
import { flushTyped, forgetAbout, loadTyped, recall, remember } from "./typed";

let stored: string | null = null;
beforeEach(async () => {
  stored = null;
  vi.spyOn(api, "typed").mockImplementation(async () => stored);
  vi.spyOn(api, "keepTyped").mockImplementation(async (t) => void (stored = t));
  await loadTyped();
});
const like = { written: "", isPrivate: false };

test("what was typed is there again after closing", async () => {
  remember("new", { written: "A thought", isPrivate: true });
  expect(await flushTyped()).toBe(true);
  await loadTyped();
  expect(recall("new", like)).toEqual({ written: "A thought", isPrivate: true });
  remember("new", null);
  await flushTyped();
  expect(stored).toBe(null);
});

test("a failure is reported, and tried again", async () => {
  vi.spyOn(api, "keepTyped").mockRejectedValueOnce(new Error("full"));
  remember("new", { written: "A", isPrivate: false });
  expect(await flushTyped()).toBe(false);
  expect(await flushTyped()).toBe(true);
  expect(stored).toContain('"A"');
});

test("nonsense from a backup is ignored", async () => {
  for (stored of ["[1]", "{", '{"new":3}', '{"new":{"written":{},"isPrivate":false}}', '{"new":{"written":"x"}}']) {
    await loadTyped();
    expect(recall("new", like)).toBeUndefined();
  }
  expect(recall("constructor", {})).toBeUndefined();
});

test("nothing stays about what is gone", async () => {
  remember("passage:abc:1-2", { why: "x" });
  remember("code:def", { edits: {} });
  forgetAbout("abc");
  await flushTyped();
  expect(JSON.parse(stored!)).toEqual({ "code:def": { edits: {} } });
});
