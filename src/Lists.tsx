import { useEffect, useRef, useState, type DragEvent } from "react";
import type { Run } from "./App";
import { api, type Coding, type Snapshot } from "./api";
import { DropZone } from "./DropZone";
import { Foldered, NewFolder } from "./Folders";
import { HINT } from "./interpret";
import { whoseNews } from "./news";
import { NewDot } from "./NewsList";
import { draggedPassage, PASSAGE } from "./passages";
import { day, Menu } from "./ui";

/** Sources: PDFs, and field notes, of which the unfinished ones come first. */
export function Sources(props: {
  snap: Snapshot;
  codings: Coding[];
  /** The draft or source that is open. */
  current: string | null;
  run: Run;
  onSnap: (snap: Snapshot) => void;
  /** Whether this is an iPad, where files can only be chosen. */
  chooseOnly: boolean;
  onFiles: (files: File[]) => void;
  onAddNote: () => void;
  onOpenDraft: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const { snap, current } = props;
  const zone = useRef<HTMLDivElement>(null);
  const fresh = whoseNews(snap.news.people);
  return (
    <section>
      <div className="section-head">
        <h2>Sources</h2>
        <NewFolder {...props} holds="sources" />
        <Menu id="add-source-menu" label="+" name="Add a source">
          <button onClick={() => zone.current?.querySelector("input")?.click()}>Add PDFs…</button>
          <button onClick={props.onAddNote}>Write a field note</button>
        </Menu>
      </div>
      <div className="zone" ref={zone}>
        <DropZone chooseOnly={props.chooseOnly} onFiles={props.onFiles} />
      </div>
      {snap.drafts.length > 0 && (
        <ul className="drafts" aria-label="Unfinished field notes">
          {snap.drafts.map((d) => (
            <li key={d.id}>
              <button aria-current={current === d.id ? "true" : undefined} onClick={() => props.onOpenDraft(d.id)}>
                <span className="label">
                  {d.title.trim() || "Untitled"}
                  <small>Draft, only on this device</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Foldered {...props} holds="sources" held items={snap.sources} isNew={(s) => fresh.has(s.id)}>
        {(s) => (
          <button
            data-source={s.id}
            className={fresh.has(s.id) ? "is-new" : undefined}
            title={s.note ? `${s.title}, field note of ${day(s.note.date)}` : s.title}
            aria-current={current === s.id ? "true" : undefined}
            onClick={() => props.onOpen(s.id)}
          >
            <span className="label">{s.title}</span>
            {s.note && <span className="tag">field note</span>}
            {fresh.has(s.id) && <NewDot from={fresh.get(s.id)} />}
            <span className="tally">{props.codings.filter((c) => c.source === s.id).length}</span>
          </button>
        )}
      </Foldered>
      {snap.sources.length === 0 && <p className="hint">PDFs need text that can be selected. Take out names first.</p>}
    </section>
  );
}

/** No counts: what is rare can matter most. */
export function Interpretations(props: {
  snap: Snapshot;
  current: string | null;
  run: Run;
  onSnap: (snap: Snapshot) => void;
  onAdd: () => void;
  onOpen: (id: string) => void;
}) {
  const { snap, run, onSnap } = props;
  const fresh = whoseNews(snap.news.people);
  /** What a passage is held over, and what one was just added to. */
  const [over, setOver] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(null), 3000);
    return () => clearTimeout(timer);
  }, [added]);
  const drop = async (e: DragEvent, id: string) => {
    const passage = draggedPassage(e.dataTransfer);
    setOver(null);
    if (!passage) return;
    e.preventDefault();
    e.stopPropagation();
    const { source, start, end, quote } = passage;
    const next = await run(() => api.addEvidence(id, source, start, end, quote, ""));
    if (!next) return;
    onSnap(next);
    setAdded(id);
  };
  return (
    <section>
      <div className="section-head">
        <h2>Interpretations</h2>
        <NewFolder {...props} holds="interpretations" />
        <button className="plus" title="Add an interpretation" aria-label="Add an interpretation" onClick={props.onAdd}>
          +
        </button>
      </div>
      <Foldered {...props} holds="interpretations" opensFor={PASSAGE} items={snap.interpretations} isNew={(i) => fresh.has(i.id)}>
        {(i) => (
          <button
            className={`${over === i.id ? "receiving" : ""} ${fresh.has(i.id) ? "is-new" : ""}`.trim() || undefined}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(PASSAGE)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              setOver(i.id);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => void drop(e, i.id)}
            title={i.title}
            aria-current={props.current === i.id ? "true" : undefined}
            onClick={() => props.onOpen(i.id)}
          >
            <span className="label">{i.title}</span>
            {added === i.id ? (
              <span className="tag added" role="status">
                passage added
              </span>
            ) : (
              snap.private.includes(i.id) && <span className="tag">private</span>
            )}
            {fresh.has(i.id) && <NewDot from={fresh.get(i.id)} />}
          </button>
        )}
      </Foldered>
      {snap.interpretations.length === 0 && <p className="hint">{HINT}</p>}
    </section>
  );
}
