import type { NewsFrom, Snapshot } from "./api";

/** "Ben", "Ben and Cy", or "Ben, Cy and 2 others". */
export function names(people: string[]): string {
  const shown = people.length > 3 ? [...people.slice(0, 2), `${people.length - 2} others`] : people;
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/** Who did something new to each thing. */
export function whoseNews(people: NewsFrom[]): Map<string, string> {
  const by = new Map<string, string[]>();
  for (const from of people) {
    for (const item of from.items) by.set(item.id, [...(by.get(item.id) ?? []), from.name]);
  }
  return new Map([...by].map(([id, who]) => [id, names(who)]));
}

/** New passages in a source, with who marked each. */
export function newPassages(snap: Snapshot, source: string): [id: string, who: string][] {
  const fresh = new Set(snap.news.passages);
  if (!fresh.size) return [];
  const name = (id: string) => snap.coders.find((c) => c.id === id)?.name ?? "Unknown";
  return [...snap.codings, ...snap.evidence]
    .filter((p) => p.source === source && fresh.has(p.id))
    .map((p) => [p.id, name(p.coder)]);
}

export interface Bar {
  top: number;
  bottom: number;
  who: string[];
}

/** One line for passages beside each other or nearly so, because names would overlap. */
export function bars(passages: Bar[], apart: number): Bar[] {
  const out: Bar[] = [];
  for (const p of [...passages].sort((a, b) => a.top - b.top)) {
    const last = out.at(-1);
    if (last && p.top < Math.max(last.bottom, last.top + apart)) {
      last.bottom = Math.max(last.bottom, p.bottom);
      last.who = [...new Set([...last.who, ...p.who])];
    } else out.push({ ...p });
  }
  return out;
}
