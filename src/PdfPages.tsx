import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Run } from "./align";
import { openPdf, type PDFDocumentProxy, type PDFPageProxy } from "./pdf";
// After `pdf`, whose library it builds on.
import { TextLayerBuilder } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";

/** The words of a page that is being shown, as invisible text on top of its picture. */
export interface Layer {
  /** Counts from 0. */
  page: number;
  box: HTMLElement;
  shown: string;
  parts: { element: HTMLElement; start: number; text: string; marks: string }[];
}

/** Fonts with letters as wide as in most PDFs. What a computer uses by itself can be much wider. */
const LIKELY: Record<string, string> = {
  serif: '"Times New Roman", "Liberation Serif", Times, serif',
  "sans-serif": 'Arial, "Liberation Sans", Helvetica, sans-serif',
};

/**
 * Lay the invisible words more closely over those in the picture. PDF.js estimates how much
 * to stretch each line, but marks and selections could be a letter off. The PDF knows how
 * long each line is.
 */
async function fit(page: PDFPageProxy, box: HTMLElement, elements: HTMLElement[]) {
  const { items } = await page.getTextContent({ includeMarkedContent: true });
  const lines = items.flatMap((item) => ("str" in item ? [item] : []));
  if (lines.length !== elements.length || !box.isConnected) return;
  const straight = elements.flatMap((element, i) => {
    const likely = LIKELY[element.style.fontFamily];
    const { str, width } = lines[i]!;
    const turned = parseFloat(element.style.getPropertyValue("--rotate") || "0") !== 0;
    return likely && !turned && width > 0 && str.trim() ? [{ element, likely, width }] : [];
  });
  // First all changes and then all measuring, or the page would be laid out again for each.
  for (const { element, likely } of straight) {
    element.style.fontFamily = likely;
    element.style.setProperty("--scale-x", "1");
  }
  const { rotation, width: across } = page.getViewport({ scale: 1 });
  const scale = box.getBoundingClientRect().width / across;
  const long = straight.map(({ element }) => {
    const { width, height } = element.getBoundingClientRect();
    return rotation % 180 ? height : width;
  });
  straight.forEach(({ element, width }, i) => {
    if (long[i]) element.style.setProperty("--scale-x", String((width * scale) / long[i]));
  });
}

/** Room for a few pages above and below the ones in view. */
const NEAR = "1200px 0px";
/** Safari on iPad can't draw larger pictures. */
const MAX_PIXELS = 16_000_000;
/** Between pages, as in the styles. */
const GAP = 34;
const ZOOMS = [1, 1.25, 1.5, 2, 2.5, 3];

/** Open a PDF for as long as something shows it. */
export function usePdf(load: () => Promise<Uint8Array | null>, on: unknown[]) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    let opened: PDFDocumentProxy | undefined;
    setPdf(null);
    setError(null);
    void (async () => {
      try {
        const bytes = await load();
        if (!bytes || !current) return;
        opened = await openPdf(bytes);
        if (current) setPdf(opened);
        else void opened.loadingTask.destroy();
      } catch (e) {
        if (current) setError(e && typeof e === "object" && "message" in e ? String(e.message) : String(e));
      }
    })();
    return () => {
      current = false;
      void opened?.loadingTask.destroy();
    };
  }, on);
  return { pdf, error };
}

/**
 * All pages of a PDF below each other. `paint` is called for each page once its words
 * are there, and again whenever a different `paint` is given.
 */
export function PdfPages(props: {
  pdf: PDFDocumentProxy;
  paint: (layer: Layer) => void;
  /** One of `ZOOMS`, as chosen in the footer. */
  zoom: number;
}) {
  const { pdf, paint, zoom } = props;
  const box = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<PDFPageProxy[]>([]);
  const [failed, setFailed] = useState(false);
  const [room, setRoom] = useState(0);

  useEffect(() => {
    let current = true;
    // All sizes are needed first, or the pages would jump while scrolling.
    Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1))).then(
      (all) => current && setPages(all),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [pdf]);

  useLayoutEffect(() => {
    const measure = () => setRoom(Math.floor(box.current?.clientWidth ?? 0));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const width = Math.min(room, 860) * ZOOMS[zoom]!;
  const before = useRef(width);
  // Keep the same words in view when pages get another size.
  useLayoutEffect(() => {
    const [old, now] = [before.current, width];
    before.current = width;
    const view = box.current!.closest("article");
    if (!view || !old || !now || old === now) return;
    const top = box.current!.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop;
    let left = view.scrollTop - top;
    let next = top;
    if (left <= 0) return;
    for (const page of pages) {
      const { width: w, height: h } = page.getViewport({ scale: 1 });
      const tall = (h / w) * old;
      if (left < tall + GAP) {
        view.scrollTop = next + (Math.min(left, tall) / old) * now;
        return;
      }
      left -= tall + GAP;
      next += (h / w) * now + GAP;
    }
  }, [width, pages]);

  return (
    <>
      {failed && <p className="error">A page of this PDF can't be read. It may be damaged.</p>}
      <div className="pages" ref={box}>
        {room > 0 &&
          pages.map((page, i) => (
            <Page key={i} page={page} room={width} paint={paint} />
          ))}
      </div>
    </>
  );
}

/** Below the pages, where it covers none of them. */
export function PagesFooter(props: { zoom: number; onZoom: (zoom: number) => void }) {
  const { zoom, onZoom } = props;
  return (
    <footer className="zoom">
      <button aria-label="Smaller" disabled={zoom === 0} onClick={() => onZoom(zoom - 1)}>
        −
      </button>
      <button aria-label="Larger" disabled={zoom === ZOOMS.length - 1} onClick={() => onZoom(zoom + 1)}>
        +
      </button>
    </footer>
  );
}

function Page(props: { page: PDFPageProxy; room: number; paint: (layer: Layer) => void }) {
  const { page, room, paint } = props;
  const box = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [layer, setLayer] = useState<Layer | null>(null);
  const [failed, setFailed] = useState(false);
  const plain = page.getViewport({ scale: 1 });
  const scale = room / plain.width;

  useEffect(() => {
    const observer = new IntersectionObserver((seen) => setNear(seen.at(-1)!.isIntersecting), {
      root: box.current!.closest("article"),
      rootMargin: NEAR,
    });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  // The picture goes again when far away: many large ones don't fit in memory.
  useEffect(() => {
    if (!near) return;
    // A fresh canvas each time: PDF.js can't draw twice on one at once.
    const canvas = document.createElement("canvas");
    let task: ReturnType<PDFPageProxy["render"]> | undefined;
    // Not for every step while a window is being resized.
    const timer = setTimeout(() => {
      const sharpest = Math.sqrt(MAX_PIXELS / (plain.width * plain.height));
      const viewport = page.getViewport({ scale: Math.min(scale * window.devicePixelRatio, sharpest) });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      task.promise.then(
        () => picture.current?.replaceChildren(canvas),
        (e) => e?.name !== "RenderingCancelledException" && setFailed(true),
      );
    }, picture.current!.hasChildNodes() ? 150 : 0);
    return () => {
      clearTimeout(timer);
      task?.cancel();
    };
  }, [near, page, scale]);
  useEffect(() => {
    if (!near) picture.current!.replaceChildren();
  }, [near]);

  // The words stay once they are there, so that a selection isn't lost.
  const wanted = near || layer !== null;
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    let elements: HTMLElement[] = [];
    let texts: string[] = [];
    const builder = new TextLayerBuilder({
      pdfPage: page as never,
      highlighter: {
        setTextMapping: (e: HTMLElement[], t: string[]) => ([elements, texts] = [e, t]),
        enable() {},
        disable() {},
      } as never,
    });
    box.current!.append(builder.div);
    builder
      .render({
        viewport: page.getViewport({ scale: 1 }),
        images: undefined as never,
        // The same as when the text was read.
        textContentParams: { includeMarkedContent: true },
      })
      // Without it, marks are less exact, but all there.
      .then(() => (current ? fit(page, box.current!, elements).catch(() => undefined) : undefined))
      .then(
        () => {
          if (!current) return;
          let start = 0;
          const parts = elements.map((element, i) => {
            const text = texts[i]!;
            start += text.length;
            return { element, start: start - text.length, text, marks: "" };
          });
          setLayer({ page: page.pageNumber - 1, box: box.current!, shown: texts.join(""), parts });
        },
        () => current && setFailed(true),
      );
    return () => {
      current = false;
      builder.cancel();
      builder.div.remove();
      setLayer(null);
    };
  }, [wanted, page]);

  useEffect(() => {
    if (layer) paint(layer);
  }, [layer, paint]);

  return (
    <div
      className="page"
      ref={box}
      data-page={page.pageNumber}
      style={{
        width: plain.width * scale,
        height: plain.height * scale,
        ["--total-scale-factor" as string]: scale,
      }}
    >
      <div className="picture" ref={picture} />
      {failed && <p className="error">This page can't be shown.</p>}
    </div>
  );
}

/**
 * Put marks on a page's words. Only touches words whose marks changed, because
 * replacing words that are being selected would end the selection.
 */
export function dress<T>(
  layer: Layer,
  runs: Run<T>[],
  /** Identifies how a run looks. */
  look: (run: Run<T>) => string,
  make: (run: Run<T>, first: boolean) => HTMLElement,
) {
  let next = 0;
  for (const part of layer.parts) {
    const end = part.start + part.text.length;
    while (next < runs.length && runs[next]!.end <= part.start) next++;
    const here: Run<T>[] = [];
    for (let i = next; i < runs.length && runs[i]!.start < end; i++) here.push(runs[i]!);
    const marks = here.map((r) => `${r.start}-${r.end} ${look(r)}`).join("\n");
    if (marks === part.marks) continue;
    part.marks = marks;
    const children: (string | HTMLElement)[] = [];
    let at = part.start;
    const text = (from: number, to: number) => part.text.slice(from - part.start, to - part.start);
    for (const run of here) {
      const [from, to] = [Math.max(run.start, part.start), Math.min(run.end, end)];
      if (from > at) children.push(text(at, from));
      const mark = make(run, run.start >= part.start);
      mark.textContent = text(from, to);
      // Tells PDF.js that this is part of a line, not a line of its own.
      mark.classList.add("highlight");
      children.push(mark);
      at = to;
    }
    if (at < end) children.push(text(at, end));
    part.element.replaceChildren(...children);
  }
}

/** Put the signs of marks in the margin, like a reader's notes, so that they cover no words. */
export function signs(layer: Layer) {
  const old = layer.box.querySelector(".signs");
  const marks = [...layer.box.querySelectorAll<HTMLElement>("mark[data-signs]")];
  if (marks.length === 0) return old?.remove();
  const page = layer.box.getBoundingClientRect();
  const lines = layer.parts.map((p) => p.element.getBoundingClientRect()).filter((r) => r.width > 0);
  const rows: { middle: number; left: number; signs: Set<string> }[] = [];
  for (const mark of marks) {
    const { top, bottom } = mark.getClientRects()[0] ?? mark.getBoundingClientRect();
    const middle = (top + bottom) / 2;
    let row = rows.find((r) => Math.abs(r.middle - middle) < (bottom - top) / 2);
    if (!row) {
      // Beside everything on that line.
      const left = Math.min(...lines.filter((r) => r.top < middle && r.bottom > middle).map((r) => r.left));
      rows.push((row = { middle, left: Number.isFinite(left) ? left : page.left, signs: new Set() }));
    }
    for (const sign of mark.dataset.signs!) row.signs.add(sign);
  }
  const box = document.createElement("div");
  box.className = "signs";
  box.ariaHidden = "true";
  for (const row of rows) {
    const note = document.createElement("div");
    // In parts of the page, so that they stay in place when it gets another size.
    note.style.top = `${((row.middle - page.top) / page.height) * 100}%`;
    note.style.right = `${Math.min(97, (1 - (row.left - page.left) / page.width) * 100)}%`;
    for (const sign of row.signs) {
      const one = document.createElement("span");
      one.className = "sign";
      one.dataset.sign = sign;
      note.append(one);
    }
    box.append(note);
  }
  if (old) old.replaceWith(box);
  else layer.box.append(box);
}

/** The part of a page's words that is selected, if any. */
export function selectedOn(layer: Layer, range: Range): { from: number; to: number } | null {
  const words = layer.box.querySelector(".textLayer");
  if (!words || !range.intersectsNode(words)) return null;
  const until = (node: Node, offset: number) => {
    const before = document.createRange();
    before.setStart(words, 0);
    before.setEnd(node, offset);
    return before.toString().length;
  };
  const from = words.contains(range.startContainer) ? until(range.startContainer, range.startOffset) : 0;
  const to = words.contains(range.endContainer) ? until(range.endContainer, range.endOffset) : layer.shown.length;
  return from < to ? { from, to } : null;
}
