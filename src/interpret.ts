// How interpretations are written down, and how they are shown.

import type { Bearing, InterpretationEdit } from "./api";

export const HINT = "What something means to the people you study, or what you think is going on.";
export const BEARINGS: Record<Bearing, string> = {
  supports: "Supports",
  challenges: "Challenges",
  unsure: "Unsure",
};
export const BEARING_COLOURS: Record<Bearing, string> = {
  supports: "#2f7f79",
  challenges: "#b3402a",
  unsure: "#7d8784",
};

/** Just what can be edited. */
export const editable = ({ order, title, text, status }: InterpretationEdit): InterpretationEdit => ({
  order, title, text, status,
});

const LONGEST_TITLE = 120;

/** The first line is what an interpretation is called. If that is a long one, its beginning is. */
export function titled(written: string): { title: string; text: string } {
  const all = written.trim();
  const [first = "", ...rest] = all.split("\n");
  if (first.length <= LONGEST_TITLE) return { title: first.trim(), text: rest.join("\n").trim() };
  const cut = first.slice(0, LONGEST_TITLE);
  const space = cut.lastIndexOf(" ");
  // Never half of an emoji.
  const beginning = space > 0 ? cut.slice(0, space) : cut.replace(/[\ud800-\udbff]$/, "");
  return { title: `${beginning}…`, text: all };
}
