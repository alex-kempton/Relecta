import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { Run } from "./App";
import { api, type Snapshot } from "./api";
import { FolderChoice } from "./Folders";
import { forgetAbout } from "./typed";
import { Dialog } from "./ui";

/** How long to hold a finger on something, and how far it may slip meanwhile. */
const HOLD = 450;
const SLIP = 10;

/**
 * Around lists of sources. Right-clicking one, or holding a finger on it, shows what can be done
 * with it. Each has its ID in `data-source`.
 */
export function SourceMenu(props: { snap: Snapshot; run: Run; onSnap: (snap: Snapshot) => void; children: ReactNode }) {
  const { snap, run } = props;
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLElement>(null);
  const holding = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number }>(null);
  /** The menu came up under a finger, so lifting it isn't a tap. */
  const held = useRef(false);

  const open = (target: EventTarget, x: number, y: number) => {
    const on = (target as Element).closest<HTMLElement>("[data-source]");
    if (!on) return false;
    from.current = on;
    // From the keyboard, there is no place.
    const { left, bottom } = on.getBoundingClientRect();
    setMenu({ id: on.dataset.source!, x: x || left + 16, y: y || bottom });
    return true;
  };
  const letGo = () => {
    if (holding.current) clearTimeout(holding.current.timer);
    holding.current = null;
  };
  useEffect(() => letGo, []);

  useEffect(() => {
    if (!menu) return;
    box.current?.focus();
    const outside = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setMenu(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || box.current?.querySelector("dialog")) return;
      setMenu(null);
      from.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  const source = menu && snap.sources.find((s) => s.id === menu.id);
  const going = asking && snap.sources.find((s) => s.id === asking);
  return (
    <>
      <div
        className="with-menu"
        onContextMenu={(e) => {
          if (open(e.target, e.clientX, e.clientY)) e.preventDefault();
        }}
        onPointerDown={(e: PointerEvent) => {
          letGo();
          held.current = false;
          if (e.pointerType === "mouse") return;
          const { target, clientX: x, clientY: y } = e;
          holding.current = { x, y, timer: setTimeout(() => (held.current = open(target, x, y)), HOLD) };
        }}
        onPointerMove={(e) => {
          const start = holding.current;
          if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLIP) letGo();
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onClickCapture={(e) => {
          if (!held.current) return;
          held.current = false;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {props.children}
      </div>
      {menu && source && (
        <div
          className="menu-items source-menu"
          ref={box}
          role="group"
          aria-label={source.title}
          tabIndex={-1}
          style={{ left: Math.min(menu.x, window.innerWidth - 270), top: Math.min(menu.y, window.innerHeight - 130) }}
        >
          {!source.note && (
            <FolderChoice
              id="source-folder"
              item={source}
              holds="sources"
              snap={snap}
              run={run}
              onSnap={(next) => {
                props.onSnap(next);
                setMenu(null);
              }}
            />
          )}
          {snap.unsent.includes(source.id) ? (
            <button
              id="delete-source"
              onClick={() => {
                setMenu(null);
                setAsking(source.id);
              }}
            >
              Delete…
            </button>
          ) : (
            <p className="hint">Shared with colleagues, so it can't be deleted.</p>
          )}
        </div>
      )}
      {going && (
        <Dialog title={`Delete “${going.title}”?`} onClose={() => setAsking(null)}>
          <p>
            {going.note ? "The field note" : "The PDF"}, with all codes and links to interpretations in it, is deleted
            from this computer for good. Words from it that are in the text of an interpretation stay there, so check those too.
          </p>
          <div className="actions">
            <button onClick={() => setAsking(null)}>Keep it</button>
            <button
              className="danger"
              id="delete-now"
              onClick={async () => {
                const next = await run(() => api.removeSource(going.id));
                setAsking(null);
                if (!next) return;
                forgetAbout(going.id);
                props.onSnap(next);
              }}
            >
              {going.note ? "Delete field note" : "Delete source"}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
