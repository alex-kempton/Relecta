// What goes into a Word document.

import type { Snapshot } from "./api";
import { flatten } from "./CodeTree";
import { decisionOn, shownVersion } from "./Decisions";
import type { Paragraph } from "./docx";
import { blocks, placeName } from "./links";

export interface Wanted {
  /** Interpretations, by ID. */
  interpretations: string[];
  /** The passages linked to them. */
  passages: boolean;
  codes: boolean;
}

/** As in the list: folder by folder, then the rest. */
export function inOrder<T extends { folder?: string }>(items: T[], snap: Snapshot): T[] {
  const folders = snap.folders ?? [];
  const place = (item: T) => {
    const at = folders.findIndex((f) => f.id === item.folder);
    return at < 0 ? folders.length : at;
  };
  return items.map((item, i) => ({ item, i })).sort((a, b) => place(a.item) - place(b.item) || a.i - b.i).map((x) => x.item);
}

export function report(snap: Snapshot, wanted: Wanted, date: string): Paragraph[] {
  const out: Paragraph[] = [
    { style: "Title", text: snap.name },
    { style: "Note", text: `Exported from Relecta on ${date}` },
  ];
  // Texts can link to a private interpretation. Its title stays out, unless it is exported itself.
  const names = {
    ...snap,
    interpretations: snap.interpretations.filter((i) => !snap.private.includes(i.id) || wanted.interpretations.includes(i.id)),
  };
  const order = new Map(snap.sources.map((s, i) => [s.id, i]));
  const byPlace = (a: { source: string; start: number }, b: { source: string; start: number }) =>
    order.get(a.source)! - order.get(b.source)! || a.start - b.start;
  const passage = (p: { quote: string; source: string; start: number; coder: string }, did: string) => {
    const source = snap.sources.find((s) => s.id === p.source);
    // Alone, it is clear who it was.
    const who = snap.coders.length > 1 && snap.coders.find((c) => c.id === p.coder)?.name;
    out.push({ style: "Quote", text: p.quote });
    out.push({ style: "Citation", text: `— ${source ? placeName(source, p.start) : "Unknown"}${who ? `, ${did} by ${who}` : ""}` });
  };
  const folderOf = (item: { folder?: string }) => {
    const folder = (snap.folders ?? []).find((f) => f.id === item.folder);
    if (folder) out.push({ style: "Note", text: `Folder: ${folder.name}` });
  };

  const chosen = inOrder(snap.interpretations.filter((i) => wanted.interpretations.includes(i.id)), snap);
  if (chosen.length) out.push({ style: "Heading1", text: "Interpretations" });
  for (const i of chosen) {
    out.push({ style: "Heading2", text: i.title });
    folderOf(i);
    if (decisionOn(snap, i.id, "text")) {
      out.push({ style: "Note", text: "There are several versions of this text to choose from. This is one of them." });
    }
    for (const { quote, lines } of blocks(shownVersion(i, snap).text, names)) {
      lines.forEach((text) => out.push({ style: quote ? (text.startsWith("— ") ? "Citation" : "Quote") : "Normal", text }));
    }
    if (!wanted.passages) continue;
    const linked = snap.evidence.filter((e) => e.interpretation === i.id).sort(byPlace);
    if (linked.length) out.push({ style: "Heading3", text: "Passages" });
    for (const e of linked) {
      passage(e, "added");
      // Links in it are named like those in texts.
      for (const { lines } of blocks(e.why, names)) lines.forEach((text) => out.push({ style: "Normal", text }));
    }
  }

  if (wanted.codes && snap.codes.length) {
    out.push({ style: "Heading1", text: "Codes" });
    for (const top of inOrder(snap.codes.filter((c) => c.parent === null), snap)) {
      const path: string[] = [];
      for (const { code, depth } of flatten(snap.codes, top)) {
        path.splice(depth, Infinity, code.name);
        out.push({ style: "Heading2", text: path.join(" › ") });
        if (depth === 0) folderOf(code);
        for (const { lines } of blocks(code.definition, names)) lines.forEach((text) => out.push({ style: "Normal", text }));
        snap.codings.filter((c) => c.code === code.id).sort(byPlace).forEach((c) => passage(c, "coded"));
      }
    }
  }
  return out;
}
