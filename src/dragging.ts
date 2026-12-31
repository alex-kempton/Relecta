// Selecting with the mouse. On a PDF's page, words float in empty space, and there WebKit
// often takes the end of the paragraph for what is nearest. So this looks for that itself.

import type { Layer } from "./PdfPages";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
const outside = (at: number, from: number, to: number) => Math.max(from - at, at - to, 0);

/** Which box is meant by a point: one on the nearest line, and on that line the closest. */
export function nearest(boxes: Box[], x: number, y: number): number {
  const middle = (b: Box) => (b.top + b.bottom) / 2;
  const least = (all: number[], far: (b: Box) => number) =>
    all.reduce((best, i) => (best < 0 || far(boxes[i]!) < far(boxes[best]!) ? i : best), -1);
  const every = boxes.map((_, i) => i);
  // Lines can overlap a little, so what is around their middle counts.
  const first = boxes[least(every, (b) => outside(y, middle(b) - (b.bottom - b.top) / 4, middle(b) + (b.bottom - b.top) / 4))];
  if (!first) return -1;
  const line = every.filter((i) => {
    const b = boxes[i]!;
    return Math.abs(middle(b) - middle(first)) < Math.max(b.bottom - b.top, first.bottom - first.top) / 2;
  });
  return least(line, (b) => outside(x, b.left, b.right));
}

/**
 * How far each line can reach on every side, so that together they fill the page without overlapping:
 * halfway to the next one, or to the edge.
 */
export function roomAround(boxes: Box[], page: Box): Box[] {
  const middle = (b: Box) => (b.top + b.bottom) / 2;
  const share = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1;
  const tall = boxes.map((b, i) => {
    let [top, bottom] = [page.top, page.bottom];
    boxes.forEach((o, j) => {
      if (i === j || !share(b, o)) return;
      if (middle(o) < middle(b)) top = Math.max(top, Math.min(b.top, (o.bottom + b.top) / 2));
      if (middle(o) > middle(b)) bottom = Math.min(bottom, Math.max(b.bottom, (b.bottom + o.top) / 2));
    });
    return { ...b, top, bottom };
  });
  return tall.map((b, i) => {
    let [left, right] = [page.left, page.right];
    tall.forEach((o, j) => {
      if (i === j || share(b, o) || Math.min(b.bottom, o.bottom) <= Math.max(b.top, o.top)) return;
      if (o.left < b.left) left = Math.max(left, Math.min(b.left, (o.right + b.left) / 2));
      else right = Math.min(right, Math.max(b.right, (b.right + o.left) / 2));
    });
    const own = boxes[i]!;
    const more = (far: number) => Math.max(0, far);
    return { left: more(own.left - left), top: more(own.top - b.top), right: more(right - own.right), bottom: more(b.bottom - own.bottom) };
  });
}

interface Caret {
  node: Text;
  offset: number;
}

/** The place between two letters that is nearest to a point on the screen. */
function caretAt(layers: Layer[], x: number, y: number): Caret | null {
  const pages = layers.map((l) => l.box.getBoundingClientRect());
  const layer = layers[pages.reduce((best, p, i) => (outside(y, p.top, p.bottom) < outside(y, pages[best]!.top, pages[best]!.bottom) ? i : best), 0)];
  if (!layer) return null;
  const parts = layer.parts.filter((p) => p.text.trim());
  // On a page turned on its side, lines run up or down.
  const turned = Number(layer.box.querySelector<HTMLElement>(".textLayer")?.dataset.mainRotation ?? 0) % 180 !== 0;
  const range = document.createRange();
  const boxes = parts.map(({ element }) => {
    // Only the words, without the room around them.
    range.selectNodeContents(element);
    const { left, top, right, bottom } = range.getBoundingClientRect();
    return turned ? { left: top, top: left, right: bottom, bottom: right } : { left, top, right, bottom };
  });
  const part = parts[turned ? nearest(boxes, y, x) : nearest(boxes, x, y)];
  if (!part) return null;

  const letters: { node: Text; from: number; to: number; x: number; y: number; far: number }[] = [];
  const walk = document.createTreeWalker(part.element, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    let from = 0;
    for (const letter of node.data) {
      const to = from + letter.length;
      range.setStart(node, from);
      range.setEnd(node, to);
      const r = range.getBoundingClientRect();
      const far = turned ? outside(y, r.top, r.bottom) : outside(x, r.left, r.right);
      letters.push({ node, from, to, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, far });
      from = to;
    }
  }
  const [first, last] = [letters[0], letters.at(-1)];
  if (!first || !last) return null;
  const letter = letters.reduce((best, l) => (l.far < best.far ? l : best));
  // Whichever way it is written.
  const way = turned ? last.y - first.y : last.x - first.x;
  const beyond = turned ? y - letter.y : x - letter.x;
  const after = way < 0 ? beyond < 0 : beyond > 0;
  return { node: letter.node, offset: after ? letter.to : letter.from };
}

/** Follow the mouse from where it was pressed, until it is let go. `done` is called if it was dragged. */
export function selectByMouse(down: MouseEvent, layers: () => Layer[], done: () => void) {
  // Whole words, and going on with a selection, are left to the system.
  if (down.button !== 0 || down.detail > 1 || down.shiftKey) return;
  const start = caretAt(layers(), down.clientX, down.clientY);
  const view = (down.target as Element).closest("article");
  if (!start || !view) return;
  // Or WebKit would select in its own way too, and have the last word. This also keeps it from
  // leaving what was selected or written in before.
  down.preventDefault();
  window.getSelection()?.removeAllRanges();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  let { clientX: x, clientY: y } = down;
  let dragged = false;
  let scrolling = 0;

  const extend = () => {
    // The words may have been marked anew meanwhile.
    if (!start.node.isConnected) return stop();
    const end = caretAt(layers(), x, y);
    if (end) window.getSelection()?.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
  };
  /** Go on while the mouse is held above or below the pages. */
  const scroll = () => {
    const { top, bottom } = view.getBoundingClientRect();
    const past = y < top ? y - top : y > bottom ? y - bottom : 0;
    scrolling = 0;
    if (!past) return;
    view.scrollTop += Math.max(-24, Math.min(24, past / 3));
    extend();
    scrolling = requestAnimationFrame(scroll);
  };
  const move = (e: MouseEvent) => {
    if (!(e.buttons & 1)) return stop();
    if (!dragged && Math.hypot(e.clientX - x, e.clientY - y) < 3) return;
    dragged = true;
    ({ clientX: x, clientY: y } = e);
    extend();
    if (!scrolling) scroll();
  };
  const stop = () => {
    cancelAnimationFrame(scrolling);
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  const up = () => {
    stop();
    if (dragged) done();
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}
