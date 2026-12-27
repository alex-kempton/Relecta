// Searching everything in a project. Capitals, accents and line breaks don't matter.

import { findLinks, linkLabel, type Names } from "./links";

/** A text made ready for searching, and where its characters came from. */
export interface Folded {
  text: string;
  /**
   * Pairs of a place in `text` and that same place in the original, wherever the distance
   * between the two changes. That is rare, so this stays small for long texts too.
   */
  shifts: number[];
}

const SAME: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "„": '"', "–": "-", "—": "-", "‑": "-" };

export function fold(text: string): Folded {
  const out: string[] = [];
  const shifts = [0, 0];
  let length = 0;
  let apart = 0;
  const add = (piece: string, from: number) => {
    if (from - length !== apart) {
      apart = from - length;
      shifts.push(length, from);
    }
    out.push(piece);
    length += piece.length;
  };
  // Most of a text is plain letters, which can go a word at a time.
  const word = /[!-~]+/y;
  let space = false;
  for (let i = 0; i < text.length; ) {
    word.lastIndex = i;
    const plain = word.exec(text)?.[0];
    if (plain) {
      add(plain.toLowerCase(), i);
      space = false;
      i += plain.length;
      continue;
    }
    const char = String.fromCodePoint(text.codePointAt(i)!);
    if (/\s/.test(char)) {
      if (!space) add(" ", i);
      space = true;
    } else {
      const lower = (SAME[char] ?? char.normalize("NFD").replace(/[\p{M}\u00ad\u200b]/gu, "")).toLowerCase();
      // One character can become several, which all came from the same place.
      for (const unit of lower.split("")) add(unit, i);
      if (lower) space = false;
    }
    i += char.length;
  }
  return { text: out.join(""), shifts };
}

/** Where a character of a folded text was in the original. */
function origin({ shifts }: Folded, at: number): number {
  let [low, high] = [0, shifts.length / 2 - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (shifts[middle * 2]! <= at) low = middle;
    else high = middle - 1;
  }
  return shifts[low * 2 + 1]! + at - shifts[low * 2]!;
}

export interface Hit {
  start: number;
  end: number;
}

/** Enough to go through by hand. */
const MOST = 200;

/** Where `wanted`, itself folded, occurs in the text that `folded` was made from. */
export function find(text: string, folded: Folded, wanted: string): Hit[] {
  const hits: Hit[] = [];
  if (!wanted) return hits;
  for (let i = folded.text.indexOf(wanted); i >= 0 && hits.length < MOST; i = folded.text.indexOf(wanted, i + wanted.length)) {
    const last = origin(folded, i + wanted.length - 1);
    let end = last + (text.codePointAt(last)! > 0xffff ? 2 : 1);
    // Keep an accent with its letter.
    while (end < text.length && /\p{M}/u.test(text[end]!)) end++;
    hits.push({ start: origin(folded, i), end });
  }
  return hits;
}

/** An interpretation as it is shown, and where a place in that is in the text as it is stored. */
export function shownText(text: string, names: Names): { shown: string; stored: (hit: Hit) => Hit } {
  let shown = "";
  // Each begins somewhere in what is shown. A link counts as a whole.
  const pieces: { at: number; from: number; link?: number }[] = [];
  const add = (from: number, said: string, link?: number) => {
    if (!said) return;
    pieces.push({ at: shown.length, from, link });
    shown += said;
  };
  let start = 0;
  for (const line of text.split("\n")) {
    let done = /^> ?/.exec(line)?.[0].length ?? 0;
    for (const link of findLinks(line)) {
      if (link.from < done) continue;
      add(start + done, line.slice(done, link.from));
      add(start + link.from, linkLabel(link, names).label, start + link.to);
      done = link.to;
    }
    add(start + done, line.slice(done));
    add(start + line.length, "\n");
    start += line.length + 1;
  }
  const piece = (at: number) => pieces[Math.max(0, pieces.findLastIndex((p) => p.at <= at))]!;
  return {
    shown,
    stored: (hit) => {
      const [first, last] = [piece(hit.start), piece(hit.end - 1)];
      return {
        start: first.link === undefined ? first.from + hit.start - first.at : first.from,
        end: last.link ?? last.from + hit.end - last.at,
      };
    },
  };
}

/** Some words around a hit, on one line. */
export function around(text: string, { start, end }: Hit): { before: string; words: string; after: string } {
  const line = (s: string) => s.replace(/\s+/g, " ");
  let from = Math.max(0, start - 40);
  let to = Math.min(text.length, end + 70);
  // Whole words, if there is a space nearby.
  if (from > 0) from = Math.min(start, from + Math.max(0, text.slice(from, start).search(/\s/)));
  if (to < text.length) to = Math.max(end, end + text.slice(end, to).search(/\s\S*$/));
  return {
    before: (from > 0 ? "…" : "") + line(text.slice(from, start)).trimStart(),
    words: line(text.slice(start, end)),
    after: line(text.slice(end, to)).trimEnd() + (to < text.trimEnd().length ? "…" : ""),
  };
}
