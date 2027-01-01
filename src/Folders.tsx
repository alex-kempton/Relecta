import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { Run } from "./App";
import { api, type Folder, type Holds, type Snapshot } from "./api";
import { NewDot } from "./NewsList";
import { Dialog } from "./ui";

interface Common {
  snap: Snapshot;
  run: Run;
  onSnap: (snap: Snapshot) => void;
  holds: Holds;
}
interface Item {
  id: string;
  folder?: string;
}

const foldersFor = (snap: Snapshot, holds: Holds) => (snap.folders ?? []).filter((f) => f.holds === holds);

// Which folders are closed is up to each person, so it isn't part of the project.
const CLOSED = "closed-folders";
const closedNow = (): string[] => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(CLOSED) ?? "[]");
    return Array.isArray(kept) ? kept.map(String) : [];
  } catch {
    return [];
  }
};

/** A list in which things can be dragged from one folder to another. */
export function Foldered<T extends Item>(props: Common & {
  items: T[];
  /** Holding a finger on something shows a menu, instead of dragging it. */
  held?: boolean;
  /** Something else that can be dropped on what is in a folder, so that holding it there opens the folder. */
  opensFor?: string;
  /** Whether a colleague did something new to it. A closed folder says so too. */
  isNew: (item: T) => boolean;
  children: (item: T) => ReactNode;
}) {
  const { snap, holds, run, onSnap, items } = props;
  const [closed, setClosed] = useState(closedNow);
  const [editing, setEditing] = useState<Folder | null>(null);
  /** The folder something is held over; empty for outside any folder. */
  const [over, setOver] = useState<string | null>(null);
  const opening = useRef<{ id: string; timer: ReturnType<typeof setTimeout> }>(null);
  const stopOpening = () => {
    if (opening.current) clearTimeout(opening.current.timer);
    opening.current = null;
  };
  useEffect(() => stopOpening, []);
  const kind = `application/x-relecta-${holds}`;
  const folders = foldersFor(snap, holds);

  const toggle = (id: string) => {
    const next = closed.includes(id) ? closed.filter((c) => c !== id) : [...closed, id];
    localStorage.setItem(CLOSED, JSON.stringify(next));
    setClosed(next);
  };
  const target = (folder: string | null) => ({
    onDragOver: (e: DragEvent) => {
      const opens = folder && closed.includes(folder) && props.opensFor && e.dataTransfer.types.includes(props.opensFor);
      if (opens && opening.current?.id !== folder) {
        stopOpening();
        opening.current = { id: folder, timer: setTimeout(() => toggle(folder), 600) };
      }
      if (!e.dataTransfer.types.includes(kind)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setOver(folder ?? "");
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setOver(null);
      if (opening.current?.id === folder) stopOpening();
    },
    onDrop: async (e: DragEvent) => {
      stopOpening();
      const id = e.dataTransfer.getData(kind);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(null);
      const next = await run(() => api.putInFolder(id, folder));
      if (next) onSnap(next);
    },
  });
  const list = (inside: T[]) =>
    inside.map((item) => (
      <li
        key={item.id}
        draggable={folders.length > 0}
        onPointerDown={(e) => {
          if (props.held) e.currentTarget.draggable = folders.length > 0 && e.pointerType === "mouse";
        }}
        onDragStart={(e) => {
          e.dataTransfer.setData(kind, item.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => setOver(null)}
      >
        {props.children(item)}
      </li>
    ));

  return (
    <>
      <ul className={over === "" ? `${holds} dropping` : holds} {...target(null)}>
        {folders.map((folder) => {
          const inside = items.filter((i) => i.folder === folder.id);
          const open = !closed.includes(folder.id);
          return (
            <li key={folder.id} className={over === folder.id ? "folder dropping" : "folder"} {...target(folder.id)}>
              <div className="folder-head">
                <button className="folder-name" aria-expanded={open} title={folder.name} onClick={() => toggle(folder.id)}>
                  <span className="label">{folder.name}</span>
                  {!open && inside.some(props.isNew) && <NewDot />}
                  <span className="tally">{inside.length}</span>
                </button>
                <button
                  className="folder-edit"
                  aria-label={`Rename or delete the folder ${folder.name}`}
                  title="Rename or delete"
                  onClick={() => setEditing(folder)}
                >
                  …
                </button>
              </div>
              {open && <ul>{list(inside)}</ul>}
            </li>
          );
        })}
        {list(items.filter((i) => !folders.some((f) => f.id === i.folder)))}
      </ul>
      {editing && <FolderDialog {...props} folder={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function NewFolder(props: Common) {
  const [adding, setAdding] = useState(false);
  const label = `New folder for ${props.holds}`;
  return (
    <>
      <button className="plus new-folder" title={label} aria-label={label} onClick={() => setAdding(true)}>
        <svg width="17" height="15" viewBox="0 0 17 15" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
          <path d="M1 12.5v-10h4.5L7 4.2h9v8.3zM8.5 6.3v4.2M6.4 8.4h4.2" strokeLinejoin="round" />
        </svg>
      </button>
      {adding && <FolderDialog {...props} onClose={() => setAdding(false)} />}
    </>
  );
}

/** Make a folder, or rename or delete one. */
function FolderDialog(props: Common & { folder?: Folder; onAdded?: (id: string) => Promise<void>; onClose: () => void }) {
  const { folder, holds, run, onSnap, onClose } = props;
  const [name, setName] = useState(folder?.name ?? "");
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<Snapshot>) => {
    if (busy) return;
    setBusy(true);
    const next = await run(work);
    setBusy(false);
    if (next) onSnap(next);
    onClose();
  };
  return (
    <Dialog title={folder ? "Folder" : `New folder for ${holds}`} onClose={onClose}>
      <form
        className="folder-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            if (folder) return api.renameFolder(folder.id, name);
            const [id, next] = await api.addFolder(name, holds);
            if (!props.onAdded) return next;
            onSnap(next);
            await props.onAdded(id);
            return next;
          });
        }}
      >
        <label className="field">
          Name
          <input id="folder-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          <small>
            Colleagues see the folder and its name once you share
            {holds === "interpretations" && ", also if everything in it is private"}.
          </small>
        </label>
        <div className="actions">
          {folder && (
            <button
              type="button"
              id="delete-folder"
              title={`The ${holds} in it stay`}
              disabled={busy}
              onClick={() => act(() => api.deleteFolder(folder.id))}
            >
              Delete folder, keep its {holds}
            </button>
          )}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" id="save-folder" disabled={busy || !name.trim()}>
            {folder ? "Rename" : "Add folder"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Choose the folder of what is open, without dragging. */
export function FolderChoice(props: Common & { item: Item; id?: string }) {
  const { item, snap, holds, run, onSnap } = props;
  const [adding, setAdding] = useState(false);
  const put = async (folder: string | null) => {
    const next = await run(() => api.putInFolder(item.id, folder));
    if (next) onSnap(next);
  };
  return (
    <div className="folder-choice">
      <label>
        Folder{" "}
        <select
          id={props.id ?? "folder"}
          value={item.folder ?? ""}
          onChange={(e) => (e.target.value === "new" ? setAdding(true) : void put(e.target.value || null))}
        >
          <option value="">None</option>
          {foldersFor(snap, holds).map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
          <option value="new">New folder…</option>
        </select>
      </label>
      {adding && <FolderDialog {...props} onAdded={put} onClose={() => setAdding(false)} />}
    </div>
  );
}
