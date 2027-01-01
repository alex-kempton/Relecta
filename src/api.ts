import { Channel, invoke } from "@tauri-apps/api/core";

export interface Coder {
  id: string;
  name: string;
}
export interface Source {
  id: string;
  title: string;
  pdf: string;
  sha256: string;
  length: number;
  pages: number[];
  added_by: string;
  added_at: string;
  /** For a field note that was written in Relecta. */
  note: { date: string; place: string } | null;
  folder?: string;
}
export type Field =
  | "name" | "definition" | "colour" | "parent"
  | "order" | "title" | "text" | "status";
/** The current versions of each field. Editing sends back which ones were seen. */
export type Heads = Partial<Record<Field, string[]>>;
/** Why something a colleague deleted is still here. */
export interface KeptDespite {
  deleted_by: string[];
  in_use: boolean;
}
export interface CodeEdit {
  name: string;
  definition: string;
  colour: string;
  parent: string | null;
}
/** What a folder is for. */
export type Holds = "codes" | "interpretations" | "sources";
export interface Folder {
  id: string;
  name: string;
  holds: Holds;
}
export interface Code extends CodeEdit {
  id: string;
  /** Only counts at the top level. Other codes are where their parent is. */
  folder?: string;
  heads: Heads;
  kept: KeptDespite | null;
  /** By an AI, and accepted by whoever added it. */
  suggested?: true;
}
export interface Coding {
  id: string;
  code: string;
  source: string;
  coder: string;
  start: number;
  end: number;
  quote: string;
  created_at: string;
  /** See `Code`. */
  suggested?: true;
}
/** A passage that an AI assistant would give a code. Only on this computer. */
export interface Suggestion {
  id: string;
  source: string;
  /** One of these two. */
  code: string | null;
  proposed: string | null;
  start: number;
  end: number;
  quote: string;
  why: string;
  created_at: string;
}
/** A code that an AI assistant would add. */
export interface Proposed {
  id: string;
  name: string;
  definition: string;
  why: string;
}
/** What to set up in an assistant, for the two ways in which they connect. */
export interface Access {
  address: string;
  key: string;
  by_address: string;
  by_program: string;
}
export interface InterpretationEdit {
  /** Part of the project format, but no longer used or shown. Passed back unchanged. */
  order: string;
  title: string;
  text: string;
  /** Like `order`. */
  status: string;
}
export interface Interpretation extends InterpretationEdit {
  id: string;
  folder?: string;
  created_by: string;
  created_at: string;
  heads: Heads;
  kept: KeptDespite | null;
}
/** A passage that was added to an interpretation. */
export interface Evidence {
  id: string;
  interpretation: string;
  source: string;
  coder: string;
  start: number;
  end: number;
  quote: string;
  /** What was said about it, if anything. */
  why: string;
  created_at: string;
}
export interface NoteText {
  title: string;
  /** `2027-01-08`, or empty. */
  date: string;
  place: string;
  text: string;
}
/** A field note that is still being written. Only on this computer. */
export interface Draft extends NoteText {
  id: string;
}
/** People changed the same thing without seeing each other's change. */
export interface Decision {
  item: string;
  field: Field;
  subject: string;
  versions: Version[];
  /** For the text of interpretations: all versions in one. */
  all: string | null;
}
export interface Version {
  ids: string[];
  value: string | null;
  by: string[];
  at: string;
  /** This is itself a decision between earlier versions. */
  decided: boolean;
}
export interface Snapshot {
  path: string;
  /** Higher for a newer snapshot. */
  revision: number;
  id: string;
  name: string;
  me: string | null;
  coders: Coder[];
  sources: Source[];
  codes: Code[];
  codings: Coding[];
  interpretations: Interpretation[];
  evidence: Evidence[];
  /** Left out if there are none. */
  folders?: Folder[];
  decisions: Decision[];
  notices: { item: string; text: string }[];
  /** The latest first. */
  drafts: Draft[];
  suggestions: Suggestion[];
  proposed: Proposed[];
  rejected_codes: { id: string; name: string; instead: string | null }[];
  /** Interpretations that exist only on this computer. */
  private: string[];
  /** Sources and interpretations that were never shared, so they can still be taken back. */
  unsent: string[];
  /** Sources whose PDF isn't on this computer yet. */
  without_pdf: string[];
  folder: string | null;
  unshared: number;
  /** If it is on one's other device too. */
  nearby: Synced | null;
  messages: string[];
  /** When each colleague made the newest change that has arrived here. */
  latest: { name: string; at: string }[];
  can_share_again: boolean;
  fingerprint: string;
  /** What colleagues did that wasn't looked at on this device yet. */
  news: { people: NewsFrom[]; /** Codings and evidence. */ passages: string[] };
}
export interface NewsFrom {
  person: string;
  name: string;
  at: string;
  /** What they wrote when sharing. */
  messages: string[];
  joined: boolean;
  items: NewsItem[];
}
export interface NewsItem {
  kind: "source" | "interpretation" | "code";
  id: string;
  name: string;
  /** Such as "3 passages coded". */
  what: string;
  /** It was deleted. */
  gone: boolean;
  /** Where the first newly coded passage starts. */
  start: number | null;
}
export interface Kept {
  path: string;
  name: string;
  unshared: number;
  /** Private interpretations and unfinished field notes. */
  private: number;
  has_folder: boolean;
  /** If it is on one's other device too. */
  nearby: Synced | null;
  /** Made with an earlier version of Relecta. */
  old: boolean;
}
export interface Home {
  projects: Kept[];
  can_share: boolean;
  /** Whether Relecta can look for new versions of itself. */
  updates: boolean;
  /** Backups that can be restored without choosing a file, on iPad. */
  backups: string[];
}
/** How a project was last the same on one's other device. */
export interface Synced {
  /** Empty until everything has been exchanged once. */
  at: string;
  /** Whether nothing has changed here since. */
  all: boolean;
}
export interface OtherDevice {
  /** Whether the code is shown here, or typed. */
  shows_code: boolean;
  /** Whether it can be scanned here instead. */
  can_scan: boolean;
  /** What kind of device it is, once there is one. */
  with: string | null;
  code: string | null;
  /** The same, to scan. */
  picture: { size: number; dots: string } | null;
  pairing: boolean;
  connected: boolean;
  trouble: string | null;
  /** Projects that aren't here. */
  theirs: { id: string; name: string; coming: boolean }[];
}
export interface HistoryEntry {
  author: string;
  message: string;
  at: string;
  /** In the history of an interpretation: what its text became. */
  text?: string;
}

export function problem(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String(e.message);
  return String(e);
}

export const api = {
  home: () => invoke<Home>("home"),
  /** A version newer than this one, if there is any. */
  findUpdate: () => invoke<string | null>("find_update"),
  /** Install what `findUpdate` found, and start it. */
  installUpdate: (onProgress: (percent: number) => void) => {
    const progress = new Channel<number>();
    progress.onmessage = onProgress;
    return invoke<void>("install_update", { progress });
  },
  removeProject: (path: string) => invoke<void>("remove_project", { path }),
  createProject: (name: string, coder: string) => invoke<Snapshot>("create_project", { name, coder }),
  openProject: (path: string) => invoke<Snapshot>("open_project", { path }),
  joinProject: (folder: string) => invoke<Snapshot>("join_project", { folder }),
  restoreBackup: (path: string) => invoke<Snapshot>("restore_backup", { path }),
  /** Without a path, Relecta chooses the place. Returns the file's name. */
  backUp: (path: string | null) => invoke<string>("back_up", { path }),
  /** A Word document. Without a path, Relecta chooses the place. Returns the file's name. */
  saveDocument: async (path: string | null, replace: boolean, document: Uint8Array) => {
    await api.holdFile(document);
    return invoke<string>("save_document", { path, replace });
  },
  closeProject: () => invoke<void>("close_project"),
  joinAsNew: (name: string) => invoke<Snapshot>("join_as_new", { name }),
  joinAsExisting: (id: string) => invoke<Snapshot>("join_as_existing", { id }),
  sourceText: (id: string) => invoke<string>("source_text", { id }),
  sourcePdf: async (id: string) => new Uint8Array(await invoke<ArrayBuffer>("source_pdf", { id })),
  /** Sent ahead, for `addSource` to add. */
  holdFile: (bytes: Uint8Array) => invoke<void>("hold_file", bytes),
  addSource: (source: { title: string; pages: string[]; extractor: string }) =>
    invoke<[string, Snapshot]>("add_source", { source }),
  removeSource: (id: string) => invoke<Snapshot>("remove_source", { id }),
  addCode: (name: string, colour: string, parent: string | null) =>
    invoke<[string, Snapshot]>("add_code", { name, colour, parent }),
  updateCode: (id: string, edit: CodeEdit, before: CodeEdit, heads: Heads) =>
    invoke<Snapshot>("update_code", { id, edit, before, heads }),
  deleteCode: (id: string) => invoke<Snapshot>("delete_code", { id }),
  /** Keep a code or interpretation that a colleague deleted. */
  keep: (id: string) => invoke<Snapshot>("keep", { id }),
  decide: (d: Decision, value: string | null) =>
    invoke<Snapshot>("decide", {
      item: d.item,
      field: d.field,
      seen: d.versions.flatMap((v) => v.ids),
      value,
    }),
  addCoding: (source: string, code: string, start: number, end: number, quote: string) =>
    invoke<Snapshot>("add_coding", { source, code, start, end, quote }),
  removeCoding: (id: string) => invoke<Snapshot>("remove_coding", { id }),
  addInterpretation: (title: string, text: string, isPrivate: boolean) =>
    invoke<[string, Snapshot]>("add_interpretation", { order: "first", title, text, private: isPrivate }),
  /** Also returns the versions that now hold exactly what was typed. */
  updateInterpretation: (id: string, edit: InterpretationEdit, before: InterpretationEdit, heads: Heads) =>
    invoke<[Heads, Snapshot]>("update_interpretation", { id, edit, before, heads }),
  setPrivate: (id: string, isPrivate: boolean) =>
    invoke<Snapshot>("set_private", { id, private: isPrivate }),
  deleteInterpretation: (id: string) => invoke<Snapshot>("delete_interpretation", { id }),
  /** This was opened, so what is new about it was seen. */
  see: (item: string) => invoke<Snapshot>("see", { item }),
  /** The list of what is new was read. */
  readNews: () => invoke<Snapshot>("read_news"),
  seeAll: () => invoke<Snapshot>("see_all"),
  addFolder: (name: string, holds: Holds) => invoke<[string, Snapshot]>("add_folder", { name, holds }),
  renameFolder: (id: string, name: string) => invoke<Snapshot>("rename_folder", { id, name }),
  /** What is in it stays. */
  deleteFolder: (id: string) => invoke<Snapshot>("delete_folder", { id }),
  /** Put a code or interpretation in a folder, or in none. */
  putInFolder: (item: string, folder: string | null) => invoke<Snapshot>("put_in_folder", { item, folder }),
  addEvidence: (interpretation: string, source: string, start: number, end: number, quote: string, why: string) =>
    // How a passage bears on it is part of the project format, but no longer asked or shown.
    invoke<Snapshot>("add_evidence", { interpretation, source, start, end, quote, bearing: "unsure", why }),
  removeEvidence: (id: string) => invoke<Snapshot>("remove_evidence", { id }),
  addNote: (note: NoteText) => invoke<[string, Snapshot]>("add_note", { note }),
  updateNote: (id: string, note: NoteText) => invoke<Snapshot>("update_note", { id, note }),
  deleteNote: (id: string) => invoke<Snapshot>("delete_note", { id }),
  /** Make a field note into a PDF. Returns the source it became. */
  finishNote: (id: string) => invoke<[string, Snapshot]>("finish_note", { id }),
  reopenNote: (source: string) => invoke<[string, Snapshot]>("reopen_note", { source }),
  history: (item: string | null) => invoke<HistoryEntry[]>("history", { item }),
  /** What was typed but not added yet. Only on this computer. */
  typed: () => invoke<string | null>("typed"),
  keepTyped: (typed: string | null) => invoke<void>("keep_typed", { typed }),
  connect: (folder: string) => invoke<Snapshot>("connect", { folder }),
  share: (note: string) => invoke<[number, Snapshot]>("share", { note }),
  shareAgain: () => invoke<[number, Snapshot]>("share_again"),
  /** `null` if nothing changed. */
  receive: () => invoke<Snapshot | null>("receive"),
  receivePdfs: () => invoke<Snapshot | null>("receive_pdfs"),
  snapshot: () => invoke<Snapshot>("snapshot"),
  /** Returns how many were left out, because their code is itself only suggested. */
  acceptSuggestions: (ids: string[]) => invoke<[number, Snapshot]>("accept_suggestions", { ids }),
  rejectSuggestions: (ids: string[]) => invoke<Snapshot>("reject_suggestions", { ids }),
  acceptCode: (id: string, name: string, definition: string, colour: string) =>
    invoke<[string, Snapshot]>("accept_code", { id, name, definition, colour }),
  useCodeInstead: (id: string, code: string) => invoke<Snapshot>("use_code_instead", { id, code }),
  rejectCode: (id: string) => invoke<Snapshot>("reject_code", { id }),
  forgetRejected: (id: string) => invoke<Snapshot>("forget_rejected", { id }),
  /** Until the project is closed. `renew` makes a new key. */
  allowAssistant: (renew: boolean) => invoke<Access>("allow_assistant", { renew }),
  nearby: () => invoke<OtherDevice>("nearby"),
  /** A computer makes the code, and an iPad is told it. */
  pair: (code: string | null) => invoke<void>("pair", { code }),
  stopPairing: () => invoke<void>("stop_pairing"),
  unpair: () => invoke<void>("unpair"),
  copyHere: (id: string) => invoke<void>("copy_here", { id }),
  stopAssistant: () => invoke<void>("stop_assistant"),
};
