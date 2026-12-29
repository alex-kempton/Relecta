// Dragging a passage from one part of the project to another.

export interface Passage {
  source: string;
  start: number;
  end: number;
  quote: string;
}

export const PASSAGE = "application/x-relecta-passage";

/** The passage that is being dropped, if it is one. Relecta checks it against its source. */
export function draggedPassage(data: Pick<DataTransfer, "getData">): Passage | null {
  try {
    const { source, start, end, quote } = JSON.parse(data.getData(PASSAGE)) as Passage;
    const right = [source, quote].every((x) => typeof x === "string") && [start, end].every(Number.isSafeInteger);
    return right ? { source, start, end, quote } : null;
  } catch {
    return null;
  }
}
