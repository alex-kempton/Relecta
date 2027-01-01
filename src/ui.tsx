import { open, save } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function Dialog(props: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current!.open) ref.current!.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={props.title}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
    >
      <h2>{props.title}</h2>
      {props.children}
    </dialog>
  );
}

/** A button that shows a few more, for what isn't needed all the time. */
export function Menu(props: {
  id: string;
  label: ReactNode;
  name?: string;
  children: ReactNode;
  onClosed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const closed = useRef(props.onClosed);
  useEffect(() => {
    closed.current = props.onClosed;
  });
  useEffect(() => (open ? () => closed.current?.() : undefined), [open]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div className="menu" ref={box}>
      <button id={props.id} aria-label={props.name} title={props.name} aria-expanded={open} onClick={() => setOpen(!open)}>
        {props.label}
      </button>
      {open && (
        <div className="menu-items" onClick={(e) => (e.target as Element).closest("button") && setOpen(false)}>
          {props.children}
        </div>
      )}
    </div>
  );
}

/** A title above a text, as long as it needs to be. */
export function TitleField(props: {
  id: string;
  value: string;
  disabled?: boolean;
  onChange: (title: string) => void;
  onBlur: () => void;
}) {
  return (
    // What it holds is repeated in the styles, which makes it as tall as that.
    <div className="title-field" data-text={props.value}>
      <textarea
        id={props.id}
        aria-label="Title"
        placeholder="Title"
        rows={1}
        disabled={props.disabled}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.preventDefault()}
        onBlur={props.onBlur}
      />
    </div>
  );
}

const BACKUPS = [{ name: "Relecta backup", extensions: ["relectabackup"] }];
const DOCUMENTS = [{ name: "Word document", extensions: ["docx"] }];
/** A name that every system allows for a file. */
const fileName = (name: string) => name.replace(/[^\p{L}\p{N}\p{M} ._-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);

async function choosePlace(choose: "folder" | "backup" | { newBackup: string } | { newDocument: string }) {
  if (choose === "folder") return open({ directory: true });
  if (choose === "backup") return open({ filters: BACKUPS });
  if ("newBackup" in choose) return save({ defaultPath: `${choose.newBackup}.relectabackup`, filters: BACKUPS });
  return save({ defaultPath: `${fileName(choose.newDocument) || "Relecta"}.docx`, filters: DOCUMENTS });
}

/** A place on this computer, typed or chosen. */
export function PathField(props: {
  id: string;
  label: string;
  hint?: string;
  choose: Parameters<typeof choosePlace>[0];
  value: string;
  /** `chosen` is for a path from the dialog, which asks before replacing a file. */
  onChange: (path: string, chosen: boolean) => void;
}) {
  const { choose } = props;
  return (
    <label className="field">
      {props.label}
      <span className="row">
        <input id={props.id} value={props.value} onChange={(e) => props.onChange(e.target.value, false)} required />
        <button
          type="button"
          onClick={async () => {
            const path = await choosePlace(choose);
            if (typeof path === "string") props.onChange(path, true);
          }}
        >
          Browse…
        </button>
      </span>
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}

// Folders the user has agreed to share a project in. Kept here rather than
// with the project, so that a restored backup asks again.
const APPROVED = "approved-folders";
const approved = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(APPROVED) ?? "{}");
  } catch {
    return {};
  }
};
export const isApproved = (project: string, folder: string) => approved()[project] === folder;
export function approve(project: string, folder: string) {
  localStorage.setItem(APPROVED, JSON.stringify({ ...approved(), [project]: folder }));
}

export const changes = (n: number) => (n === 1 ? "1 change" : `${n} changes`);

export function when(time: string): string {
  return new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** How long ago, as `3 days ago`. */
export function ago(time: string, now = Date.now()): string {
  // Clocks of two computers can differ a little.
  const minutes = Math.max(0, (now - new Date(time).getTime()) / 60_000);
  const words = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (minutes < 1) return "just now";
  if (minutes < 60) return words.format(-Math.floor(minutes), "minute");
  if (minutes < 24 * 60) return words.format(-Math.floor(minutes / 60), "hour");
  return words.format(-Math.floor(minutes / (24 * 60)), "day");
}

/** What makes a folder arrive on this computer by itself. */
export function FolderAdvice({ joining = false }: { joining?: boolean }) {
  return (
    <ul className="hint" id="folder-advice">
      {joining && (
        <li>
          Is a folder shared with you in OneDrive not on this computer? On OneDrive’s website, select it under Shared
          and choose Add shortcut to My files.
        </li>
      )}
      <li>
        OneDrive on a Mac: right-click the folder in Finder and choose Always Keep on This Device. Otherwise files are
        only downloaded when needed, and not without internet.
      </li>
      <li>Nextcloud with virtual files: make the folder always available locally.</li>
    </ul>
  );
}

/** A date without a time, as `2027-01-08`. */
export const day = (date: string) => new Date(`${date}T12:00`).toLocaleDateString(undefined, { dateStyle: "medium" });

/** Today here, as `2027-01-08`. */
export function today(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}
