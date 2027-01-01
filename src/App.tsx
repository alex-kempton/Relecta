import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import { About } from "./About";
import { api, problem, type Access, type HistoryEntry, type Home, type Snapshot } from "./api";
import { AssistantDialog } from "./Assistant";
import { BackupDialog } from "./BackupDialog";
import { CodeTree } from "./CodeTree";
import { CodeView } from "./CodeView";
import { Waiting, waiting } from "./Decisions";
import { Importer } from "./Importer";
import { InterpretationView, NewInterpretation } from "./InterpretationView";
import type { Target } from "./links";
import { DropZone, useFileDrag } from "./DropZone";
import { ExportDialog } from "./ExportDialog";
import { Interpretations, Sources } from "./Lists";
import { describe, lastSynced, SyncedDialog, useNearby } from "./Nearby";
import { NewsList } from "./NewsList";
import { NoteView } from "./NoteView";
import { Reader } from "./Reader";
import { Search } from "./Search";
import type { Hit } from "./finding";
import { ShareDialog } from "./ShareDialog";
import { SourceMenu } from "./SourceMenu";
import { suggested, Suggestions } from "./Suggestions";
import { Resizer, SideBarToggle, useSideBar } from "./SideBar";
import { flushTyped, loadTyped } from "./typed";
import { useUpdates } from "./updates";
import { UpdatesDialog } from "./UpdatesDialog";
import { changes, Dialog, Menu, today, when } from "./ui";
import { Join, Welcome } from "./Welcome";

export type View =
  // `beside` is the interpretation open beside it; `visit` makes every jump count, even to the same place.
  | { kind: "source"; id: string; at?: number; to?: number; visit?: number; beside?: string; spot?: Hit }
  | { kind: "code"; id: string }
  // `spot` is something to point out in its text, also when it is beside a source.
  | { kind: "interpretation"; id: string; spot?: Hit }
  | { kind: "new" }
  // What an AI assistant suggested.
  | { kind: "suggestions" }
  // A field note being written.
  | { kind: "note"; id: string }
  // PDFs being checked one after the other. `added` is the last one that became a source.
  | { kind: "import"; files: File[]; now: number; added?: string }
  | null;

/** Run something that may fail; failures are shown to the user. */
export type Run = <T>(work: () => Promise<T>) => Promise<T | undefined>;

/** How often to look for colleagues' work, besides when the window is used again. */
const LOOK_EVERY = 30_000;

const HIDE_SUGGESTED = "hide-suggestions";
const NONE: never[] = [];

export function App() {
  const [snap, showSnap] = useState<Snapshot | null>(null);
  const [view, setView] = useState<View>(null);
  const [error, setError] = useState<string | null>(null);
  const [coder, setCoder] = useState("");
  const [home, setHome] = useState<Home | null>(null);
  const list = useSideBar("list", { usual: 270, min: 180, max: 480 });
  const details = useSideBar("details", { usual: 250, min: 200, max: 560 });
  const [dialog, setDialog] = useState<"share" | "waiting" | "backup" | "assistant" | "synced" | "about" | null>(null);
  // Asked to close the window or the project while something isn't shared or saved.
  const [closing, setClosing] = useState<{ what: "window" | "project"; unsaved: boolean } | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  /** Being exported: everything, or to begin with just one interpretation. */
  const [exporting, setExporting] = useState<{ only: string | null } | null>(null);
  /** While an AI assistant can read the project. */
  const [access, setAccess] = useState<Access | null>(null);
  const [hideSuggested, setHideSuggested] = useState(() => localStorage.getItem(HIDE_SUGGESTED) !== null);
  const searchField = useRef<HTMLInputElement>(null);
  const dragging = useFileDrag();
  const [other] = useNearby();

  const run: Run = useCallback(async (work) => {
    setError(null);
    try {
      return await work();
    } catch (e) {
      setError(problem(e));
      return undefined;
    }
  }, []);

  const updates = useUpdates(home?.updates ?? false, run);
  const [checking, setChecking] = useState(false);
  const check = useRef(() => {});
  useEffect(() => {
    check.current = () => {
      if (!updates) return;
      setChecking(true);
      if (updates.installing === null && updates.found !== "looking") updates.look();
    };
  });
  // From the File menu, which only a Mac has.
  useEffect(() => {
    const listening = listen("check-updates", () => check.current());
    return () => void listening.then((stop) => stop());
  }, []);

  const latest = useRef<Snapshot | null>(null);
  /** Never goes back to an older snapshot, whichever arrives last. */
  const setSnap = useCallback((next: Snapshot) => {
    if (latest.current && latest.current.revision > next.revision) return;
    latest.current = next;
    // Versions of what is no longer shown are nothing to decide about.
    showSnap({ ...next, decisions: next.decisions.filter((d) => d.field !== "order" && d.field !== "status") });
  }, []);

  const refreshHome = useCallback(() => {
    void run(async () => setHome(await api.home()));
  }, [run]);
  useEffect(() => {
    if (!snap) refreshHome();
  }, [snap, refreshHome]);

  // Colleagues' work arrives by itself, without getting in the way.
  const path = snap?.path;
  const folder = snap?.folder;
  useEffect(() => {
    if (!path || !folder) return;
    let stopped = false;
    /** Fetch for as long as there is news, but never twice at the same time. */
    const keep = (fetch: () => Promise<Snapshot | null>) => {
      let busy = false;
      return async () => {
        if (busy) return;
        busy = true;
        try {
          for (let next; !stopped && (next = await fetch()); ) {
            if (!stopped) setSnap(next);
          }
        } catch (e) {
          if (!stopped) setError(problem(e));
        }
        busy = false;
      };
    };
    const work = keep(api.receive);
    const pdfs = keep(api.receivePdfs);
    // Work never waits for a PDF, however long that takes to download.
    const look = () => void work().then(pdfs);
    look();
    const timer = setInterval(look, LOOK_EVERY);
    window.addEventListener("focus", look);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("focus", look);
    };
  }, [path, folder, setSnap]);

  // An assistant suggested something, or there is news from one's other device.
  useEffect(() => {
    if (!path) return;
    const show = () => void api.snapshot().then(setSnap, () => {});
    const listening = ["suggested", "arrived"].map((event) => listen(event, show));
    return () => listening.forEach((l) => void l.then((stop) => stop()));
  }, [path, setSnap]);

  // Set by an open text: saves what has been typed so far, and says if it could.
  const flush = useRef<(() => Promise<boolean>) | null>(null);

  const closeNow = useCallback(
    async (what: "window" | "project") => {
      if (what === "window") return getCurrentWindow().destroy();
      await run(async () => {
        await flushTyped();
        await api.closeProject();
        latest.current = null;
        showSnap(null);
        setAccess(null);
        setView(null);
        setCoder("");
        setClosing(null);
      });
    },
    [run],
  );
  /** Close, unless there is something to mention first. */
  const close = useCallback(
    async (what: "window" | "project") => {
      const texts = (await flush.current?.()) !== false;
      const unsaved = !(await flushTyped()) || !texts;
      const now = latest.current;
      if (unsaved || (now?.folder && now.unshared > 0)) setClosing({ what, unsaved });
      else await closeNow(what);
    },
    [closeNow],
  );
  useEffect(() => {
    const listening = getCurrentWindow().onCloseRequested((e) => {
      e.preventDefault();
      void close("window");
    });
    return () => void listening.then((stop) => stop());
  }, [close]);

  const took = (next: Snapshot | undefined | null) => next && setSnap(next);
  /** Show something, and on narrow screens get the list out of the way. */
  const go = (next: View) => {
    setView(next);
    // What is opened is no longer new. What was is still pointed out on its pages.
    const opened = !next ? [] : next.kind === "source" ? [next.id, next.beside] : "id" in next ? [next.id] : [];
    const fresh = latest.current?.news.people.flatMap((p) => p.items.map((i) => i.id)) ?? [];
    for (const id of new Set(opened)) if (id && fresh.includes(id)) void run(() => api.see(id)).then(took);
    const both = next?.kind === "source" && next.beside !== undefined;
    if (window.innerWidth <= (both ? 1300 : 1000)) list.tuck();
  };

  // What is open beside a source stays there until it is closed.
  const beside = view?.kind === "source" ? view.beside : undefined;
  const openSource = (id: string, at?: number, by = beside, to?: number) =>
    go({ kind: "source", id, at, to, visit: Date.now(), beside: by });
  /** Show someone's passage, also if only someone else's work was being shown. */
  const openPassage = (from: string | undefined) => (source: string, at: number, by: string) => {
    if (coder && coder !== by) setCoder("");
    openSource(source, at, from);
  };
  const openInterpretation = (id: string, spot?: Hit) =>
    go(view?.kind === "source" && view.beside ? { ...view, beside: id, spot } : { kind: "interpretation", id, spot });
  const openBeside = (id: string) =>
    go(view?.kind === "source" ? { ...view, beside: id, spot: undefined } : { kind: "interpretation", id });
  /** From an interpretation, sources open beside it. */
  const follow = (from: string) => (target: Target) => {
    if (target.kind === "passage") openSource(target.id, target.start, from, target.end);
    else if (target.kind === "source") openSource(target.id, undefined, from);
    else if (target.kind === "interpretation") openInterpretation(target.id);
    else go({ kind: "code", id: target.id });
  };
  const writeBeside = async () => {
    const added = await run(async () => {
      await flush.current?.();
      return api.addInterpretation("Untitled", "", false);
    });
    if (added) {
      setSnap(added[1]);
      openBeside(added[0]);
    }
  };
  const addNote = async () => {
    const added = await run(async () => {
      await flush.current?.();
      const empty = snap?.drafts.find((d) => !(d.title + d.place + d.text).trim());
      if (empty) return [empty.id, null] as const;
      return api.addNote({ title: "", date: today(), place: "", text: "" });
    });
    if (added) {
      if (added[1]) setSnap(added[1]);
      go({ kind: "note", id: added[0] });
    }
  };

  const { setOpen: openList } = list;
  useEffect(() => {
    const search = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
      if (!document.querySelector("#project-list") || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      openList(true);
      // The list may have been hidden until now.
      setTimeout(() => searchField.current?.select());
    };
    document.addEventListener("keydown", search);
    return () => document.removeEventListener("keydown", search);
  }, [openList]);

  const updatesWindow = updates && checking && (
    <UpdatesDialog updates={updates} open={snap !== null} onClose={() => setChecking(false)} />
  );
  const alert = error && (
    <div className="alert" role="alert">
      <span>{error}</span>
      <button onClick={() => setError(null)}>Dismiss</button>
    </div>
  );

  if (!home) return <>{alert}</>;
  if (!snap) {
    return (
      <>
        {alert}
        {updatesWindow}
        <Welcome run={run} home={home} updates={updates} onCheck={() => check.current()} onChanged={refreshHome} onOpen={(next) => void run(loadTyped).then(() => setSnap(next))} />
      </>
    );
  }
  if (!snap.me) return <>{alert}{updatesWindow}<Join snap={snap} run={run} onJoin={setSnap} /></>;

  // Ignore a view whose item has gone (for example because a colleague deleted it).
  const source = view?.kind === "source" && snap.sources.find((s) => s.id === view.id);
  const code = view?.kind === "code" && snap.codes.find((c) => c.id === view.id);
  const note = view?.kind === "note" && snap.drafts.find((d) => d.id === view.id);
  const writing = view?.kind === "interpretation" ? view.id : beside;
  const interpretation = writing !== undefined && snap.interpretations.find((i) => i.id === writing);
  const split = Boolean(source && interpretation);
  const codings = coder ? snap.codings.filter((c) => c.coder === coder) : snap.codings;
  const evidence = coder ? snap.evidence.filter((e) => e.coder === coder) : snap.evidence;

  const addFiles = (files: File[]) => go({ kind: "import", files, now: 0 });

  if (view?.kind === "import") {
    const { files, now } = view;
    const end = (added: string | undefined) => setView(added ? { kind: "source", id: added } : null);
    const next = (added: string | undefined) => {
      setError(null);
      if (now + 1 < files.length) setView({ kind: "import", files, now: now + 1, added });
      else end(added);
    };
    return (
      <>
        {alert}
        {updatesWindow}
        <Importer
          key={now}
          file={files[now]!}
          number={now + 1}
          of={files.length}
          run={run}
          onCancel={() => end(view.added)}
          onSkip={() => next(view.added)}
          onAdded={(id, after) => {
            setSnap(after);
            next(id);
          }}
        />
      </>
    );
  }

  return (
    <div className={list.open ? "app" : "app list-closed"} style={list.style}>
      {alert}
      {updatesWindow}
      <header>
        <strong className="project-name">{snap.name}</strong>
        <label>
          Work by{" "}
          <select value={coder} onChange={(e) => setCoder(e.target.value)}>
            <option value="">everyone</option>
            {snap.coders.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id === snap.me ? `${c.name} (you)` : c.name}
              </option>
            ))}
          </select>
        </label>
        <span className="spacer" />
        {access && (
          <button id="assistant-on" title="What this means, and how to turn it off" onClick={() => setDialog("assistant")}>
            Assistant can read
          </button>
        )}
        {suggested(snap) > 0 && (
          <button id="suggestions" onClick={() => go({ kind: "suggestions" })}>
            Suggestions<span className="count">{suggested(snap)}</span>
          </button>
        )}
        <NewsList
          snap={snap}
          onRead={() => void api.readNews().then(setSnap, () => {})}
          onSeeAll={() => void run(api.seeAll).then(took)}
          onOpen={({ kind, id, start }) => {
            // Someone else's work may be all that is shown.
            setCoder("");
            if (kind === "source") openSource(id, start ?? undefined);
            else if (kind === "interpretation") openInterpretation(id);
            else go({ kind, id });
          }}
        />
        {waiting(snap) > 0 && (
          <button id="waiting" onClick={() => setDialog("waiting")}>
            To decide<span className="count">{waiting(snap)}</span>
          </button>
        )}
        {other?.with && (
          <button id="synced" title={lastSynced(snap.nearby) ?? undefined} onClick={() => setDialog("synced")}>
            {describe(snap.nearby, other)}
          </button>
        )}
        <Menu id="project-menu" label="Project ▾">
          <button
            onClick={() =>
              run(async () => {
                await flush.current?.();
                setHistory(await api.history(null));
              })
            }
          >
            History
          </button>
          <button
            onClick={async () => {
              await flush.current?.();
              await flushTyped();
              setDialog("backup");
            }}
          >
            Back up…
          </button>
          <button
            id="export-all"
            onClick={async () => {
              await flush.current?.();
              setExporting({ only: null });
            }}
          >
            Export to Word…
          </button>
          {home.can_share && (
            <button id="assistant" onClick={() => setDialog("assistant")}>
              AI assistant…
            </button>
          )}
          {suggested(snap) === 0 && snap.rejected_codes.length > 0 && (
            <button onClick={() => go({ kind: "suggestions" })}>Rejected suggestions</button>
          )}
          <button onClick={() => close("project")}>Close project</button>
          {updates && (
            <button id="check-updates" onClick={() => check.current()}>
              Check for updates…
            </button>
          )}
          <button id="about" onClick={() => setDialog("about")}>
            About Relecta
          </button>
        </Menu>
        {home.can_share && (
          <button
            className="primary"
            id="share"
            onClick={async () => {
              await flush.current?.();
              setDialog("share");
            }}
          >
            Share
            {snap.folder && snap.unshared > 0 && (
              <span className="count" title={`${changes(snap.unshared)} not shared yet`}>
                {snap.unshared}
              </span>
            )}
            {snap.messages.length > 0 && (
              <span className="count attention" title={snap.messages.join("\n")}>
                !
              </span>
            )}
          </button>
        )}
      </header>

      {/* At the start of the page's first line, whatever is open. */}
      <SideBarToggle side="left" what="list" controls="project-list" open={list.open} onToggle={list.setOpen} />
      <nav aria-label="Project" id="project-list" hidden={!list.open}>
        <Search
          snap={snap}
          field={searchField}
          onOpenSource={(id, start, end) => openSource(id, start, undefined, end)}
          onOpenDraft={(id) => go({ kind: "note", id })}
          onOpenInterpretation={openInterpretation}
          onOpenPassage={openPassage(beside)}
          onOpenCode={(id) => go({ kind: "code", id })}
        >
          <SourceMenu snap={snap} run={run} onSnap={setSnap}>
            <Sources
              snap={snap}
              codings={codings}
              current={(note && note.id) || (source && source.id) || null}
              run={run}
              onSnap={setSnap}
              chooseOnly={!home.can_share}
              onFiles={addFiles}
              onAddNote={addNote}
              onOpenDraft={(id) => go({ kind: "note", id })}
              onOpen={(id) => openSource(id)}
            />
          </SourceMenu>
          <Interpretations
            snap={snap}
            current={interpretation ? interpretation.id : null}
            run={run}
            onSnap={setSnap}
            onAdd={() => go({ kind: "new" })}
            onOpen={(id) => openInterpretation(id)}
          />
          <CodeTree
            snap={snap}
            codings={codings}
            current={code ? code.id : null}
            run={run}
            onSnap={setSnap}
            onOpen={(id) => go({ kind: "code", id })}
          />
        </Search>
      </nav>
      {list.open && <Resizer side="left" label="Width of the list" {...list.resizer} />}

      <main className={split ? "split" : undefined}>
        {source && (
          <div className="pane" key="source">
            <Reader
              key={source.id}
              source={source}
              at={view?.kind === "source" ? view.at : undefined}
              to={view?.kind === "source" ? view.to : undefined}
              visit={view?.kind === "source" ? view.visit : undefined}
              snap={snap}
              codings={codings.filter((c) => c.source === source.id)}
              evidence={evidence.filter((e) => e.source === source.id)}
              // They are nobody's work yet.
              suggestions={hideSuggested || coder ? NONE : snap.suggestions.filter((s) => s.source === source.id)}
              onSuggestions={() => go({ kind: "suggestions" })}
              run={run}
              details={details}
              tools={
                <>
                  {split ? (
                    <button
                      id="close-source"
                      onClick={() => interpretation && setView({ kind: "interpretation", id: interpretation.id })}
                    >
                      Close source
                    </button>
                  ) : (
                    <select
                      id="write-beside"
                      aria-label="Write alongside this source"
                      value=""
                      onChange={({ target: { value } }) =>
                        value === "new" ? void writeBeside() : openBeside(value)
                      }
                    >
                      <option value="" disabled>
                        Write alongside…
                      </option>
                      <option value="new">New interpretation</option>
                      {snap.interpretations.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.title}
                        </option>
                      ))}
                    </select>
                  )}
                  {!split && (
                    <SideBarToggle
                      side="right"
                      what="details"
                      controls="passage-details"
                      open={details.open}
                      onToggle={details.setOpen}
                    />
                  )}
                </>
              }
              writing={split && interpretation ? interpretation.title : undefined}
              onSnap={setSnap}
              onOpen={openBeside}
              onReopened={(id, next) => {
                setView({ kind: "note", id });
                setSnap(next);
              }}
            />
          </div>
        )}
        {code && (
          <CodeView
            key={code.id}
            code={code}
            snap={snap}
            codings={codings}
            run={run}
            onSnap={setSnap}
            onDeleted={() => setView(null)}
            onOpen={(id, at) => openSource(id, at)}
            onOpenInterpretation={(id) => openInterpretation(id)}
          />
        )}
        {note && (
          <NoteView
            key={note.id}
            draft={note}
            flush={flush}
            shares={home.can_share}
            run={run}
            onSnap={setSnap}
            onDeleted={() => setView(null)}
            onFinished={(id) => go({ kind: "source", id })}
          />
        )}
        {view?.kind === "new" && (
          <div className="code-view">
            <NewInterpretation
              snap={snap}
              run={run}
              onCancel={() => setView(null)}
              onAdded={(id, next) => {
                setSnap(next);
                go({ kind: "interpretation", id });
              }}
            />
          </div>
        )}
        {interpretation && (
          <div className="pane" key="interpretation">
            {split && (
              <div className="pane-head">
                <button
                  id="close-writing"
                  onClick={() => source && setView({ kind: "source", id: source.id })}
                >
                  Close
                </button>
              </div>
            )}
            <InterpretationView
              key={interpretation.id}
              interpretation={interpretation}
              snap={snap}
              run={run}
              flush={flush}
              onSnap={setSnap}
              onDeleted={() => setView(source ? { kind: "source", id: source.id } : null)}
              onOpen={follow(interpretation.id)}
              onOpenPassage={openPassage(interpretation.id)}
              onExport={() => setExporting({ only: interpretation.id })}
              spot={view?.kind === "source" || view?.kind === "interpretation" ? view.spot : undefined}
            />
          </div>
        )}
        {view?.kind === "suggestions" && (
          <Suggestions
            snap={snap}
            run={run}
            onSnap={setSnap}
            hidden={hideSuggested}
            onHide={(hidden) => {
              if (hidden) localStorage.setItem(HIDE_SUGGESTED, "");
              else localStorage.removeItem(HIDE_SUGGESTED);
              setHideSuggested(hidden);
            }}
            onOpen={(s) => openSource(s.source, s.start, undefined, s.end)}
          />
        )}
        {!source && !code && !note && !interpretation && view?.kind !== "new" && view?.kind !== "suggestions" && (
          <p className="empty">Choose a source to read, or an interpretation to write in.</p>
        )}
      </main>
      {/* Hidden instead of taken away, because the files arrive a moment after the drop. */}
      <DropZone large hidden={!dragging} onFiles={addFiles} />

      {dialog === "share" && <ShareDialog snap={snap} onSnap={setSnap} onClose={() => setDialog(null)} />}
      {dialog === "about" && <About onClose={() => setDialog(null)} />}
      {dialog === "assistant" && (
        <AssistantDialog access={access} onAccess={setAccess} onClose={() => setDialog(null)} />
      )}
      {dialog === "synced" && other?.with && (
        <SyncedDialog synced={snap.nearby} other={other} canShare={home.can_share} onClose={() => setDialog(null)} />
      )}
      {dialog === "backup" && (
        <BackupDialog snap={snap} choosePlace={home.can_share} onClose={() => setDialog(null)} />
      )}
      {exporting && (
        <ExportDialog snap={snap} only={exporting.only} choosePlace={home.can_share} onClose={() => setExporting(null)} />
      )}
      {dialog === "waiting" && (
        <Waiting
          snap={snap}
          onSnap={setSnap}
          onOpenCode={(id) => {
            setDialog(null);
            go({ kind: "code", id });
          }}
          onOpenInterpretation={(id) => {
            setDialog(null);
            openInterpretation(id);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {closing && (
        <Dialog
          title={closing.unsaved ? "What you wrote couldn't be saved" : "Close without sharing?"}
          onClose={() => setClosing(null)}
        >
          <p>
            {closing.unsaved
              ? "If you close now, what you typed last is lost. Copy it somewhere else first."
              : `${changes(snap.unshared)} not shared yet. They are safe on this computer, but your colleagues can't see them.`}
          </p>
          <div className="actions">
            <button onClick={() => setClosing(null)}>Cancel</button>
            <button id="close-anyway" onClick={() => closeNow(closing.what)}>
              Close anyway
            </button>
            {!closing.unsaved && home.can_share && (
              <button
                className="primary"
                onClick={() => {
                  setClosing(null);
                  setDialog("share");
                }}
              >
                Share…
              </button>
            )}
          </div>
        </Dialog>
      )}
      {history && (
        <Dialog title="Project history" onClose={() => setHistory(null)}>
          <HistoryList entries={history} />
          <div className="actions">
            <button onClick={() => setHistory(null)}>Close</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

export function HistoryList(props: { entries: HistoryEntry[]; onRead?: (entry: HistoryEntry) => void }) {
  const { entries, onRead } = props;
  return (
    <ol className="history">
      {entries.map((e, i) => (
        <li key={i}>
          <span>{e.message}</span>
          <small>
            {e.author}, {when(e.at)}
          </small>
          {onRead && e.text !== undefined && <button onClick={() => onRead(e)}>Read this version</button>}
        </li>
      ))}
    </ol>
  );
}
