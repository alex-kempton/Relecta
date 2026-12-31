import { useEffect, useRef, useState, type DragEvent } from "react";

/** Files from outside. On Linux, they look like links until they are dropped. */
const holdsFiles = (data: DataTransfer | null) =>
  Boolean(data && (data.types.includes("Files") || data.types.includes("text/uri-list")));

/** Whether files are being dragged over the window. */
export function useFileDrag(): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    // Something of the project's own, such as a passage.
    let own = false;
    // What was entered last. Something new is entered before the old is left.
    let over: EventTarget | null = null;
    const show = (now: EventTarget | null) => {
      over = now;
      setDragging(now !== null);
    };
    const listeners: [string, (e: Event) => void][] = [
      ["dragstart", () => (own = true)],
      ["dragend", () => (own = false)],
      [
        "dragenter",
        (e) => {
          const files = holdsFiles((e as globalThis.DragEvent).dataTransfer);
          if (!own && files && !document.querySelector("dialog[open]")) show(e.target);
        },
      ],
      ["dragleave", (e) => e.target === over && show(null)],
      // The zone has to be there until everything has been told about the drop.
      ["drop", () => setTimeout(() => show(null))],
      // The pointer only moves like this when nothing is being dragged. What was dragged may be
      // gone from the page by then, and never have said that it ended.
      [
        "pointermove",
        () => {
          own = false;
          if (over) show(null);
        },
      ],
    ];
    for (const [kind, listener] of listeners) window.addEventListener(kind, listener);
    return () => {
      for (const [kind, listener] of listeners) window.removeEventListener(kind, listener);
    };
  }, []);
  return dragging;
}

/**
 * For dropping PDFs. The one in the list is always there, and can be pressed to choose files.
 * Each is a file field, because on Linux nothing else gets files that are dropped.
 */
export function DropZone(props: {
  large?: boolean;
  hidden?: boolean;
  /** Only a button, for an iPad. */
  chooseOnly?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const [over, setOver] = useState(false);
  const inside = useRef<EventTarget | null>(null);
  return (
    <label
      hidden={props.hidden}
      className={props.chooseOnly ? "file-button" : `file-button drop-zone${props.large ? " large" : ""}${over ? " over" : ""}`}
      onDragEnter={(e: DragEvent) => {
        inside.current = e.target;
        setOver(holdsFiles(e.dataTransfer));
      }}
      onDragLeave={(e: DragEvent) => e.target === inside.current && setOver(false)}
      onDrop={() => setOver(false)}
    >
      {props.large ? (
        <>
          <strong>Drop PDFs here to add them as sources</strong>
          <span>You can check each one before it is added.</span>
        </>
      ) : props.chooseOnly ? (
        "Choose PDFs…"
      ) : (
        <span>
          Drop PDFs here, or <u>choose…</u>
        </span>
      )}
      <input
        type="file"
        multiple
        aria-label="Add sources: PDFs"
        accept=".pdf,application/pdf"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          if (files.length) props.onFiles(files);
        }}
      />
    </label>
  );
}
