// What was typed but not added or saved yet. It is kept with the project, on this
// computer only, so that looking at something else or closing Relecta doesn't lose it.

import { api } from "./api";

let all: Record<string, unknown> = {};
let changed = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<boolean> = Promise.resolve(true);

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** Begin with what was kept with the project that has just been opened. */
export async function loadTyped() {
  clearTimeout(timer);
  changed = false;
  all = {};
  const stored = await api.typed();
  try {
    const read: unknown = JSON.parse(stored ?? "{}");
    if (isObject(read)) all = read;
  } catch {
    // It can't be read, for example in a damaged backup. Then there is nothing to go on with.
  }
}

/** What was typed there, if it looks as it should: it may come from a backup. */
export function recall<T extends object>(key: string, like: T): T | undefined {
  const found = Object.hasOwn(all, key) ? all[key] : undefined;
  if (!isObject(found)) return undefined;
  const fits = Object.entries(like).every(([k, v]) => v === null || typeof found[k] === typeof v);
  return fits ? (found as T) : undefined;
}

/** `null` once it was added, saved or given up. */
export function remember(key: string, value: object | null) {
  if (value) all[key] = value;
  else if (Object.hasOwn(all, key)) delete all[key];
  else return;
  changed = true;
  clearTimeout(timer);
  timer = setTimeout(() => void flushTyped(), 1000);
}

/** Forget what was typed about something that is gone. */
export function forgetAbout(id: string) {
  for (const key of Object.keys(all)) if (key.includes(id)) remember(key, null);
}

/** Store it now. Says if that worked. */
export function flushTyped(): Promise<boolean> {
  clearTimeout(timer);
  // One at a time, so that the latest is what stays.
  saving = saving.then(async () => {
    if (!changed) return true;
    changed = false;
    try {
      await api.keepTyped(Object.keys(all).length ? JSON.stringify(all) : null);
      return true;
    } catch {
      changed = true;
      return false;
    }
  });
  return saving;
}
