import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { HistoryList, type Run } from "./App";
import {
  api,
  type Bearing,
  type Evidence,
  type HistoryEntry,
  type Interpretation,
  type Snapshot,
} from "./api";
import { DecisionCard, decisionOn, KeptCard, shownVersion, whose, type Before } from "./Decisions";
import { FolderChoice } from "./Folders";
import { FromFile } from "./FromFile";
import { BEARING_SIGNS, BEARINGS, HINT, titled } from "./interpret";
import { mentionedIn, placeName, quoteBlock, type Target } from "./links";
import { MentionedIn } from "./MentionedIn";
import { PrivateChoice } from "./PassagePanel";
import { dragPassage, TextEditor, type Insert } from "./TextEditor";
import { ReadText } from "./ReadText";
import { recall, remember } from "./typed";
import { Dialog, Menu, TitleField, when } from "./ui";

/** Files end with a newline, which would look like an empty line here. */
const shown = (text: string) => text.replace(/\n$/, "");
/** The same text, apart from that newline? Then leave what is typed alone. */
const same = (typed: string, stored: string) => typed === stored || `${typed}\n` === stored;
const textHeads = (m: Before) => m.heads.text ?? [];
/** From this width on, the passages stand to the right of the text. */
const ROOM_BESIDE = 800;

/**
 * Texts save themselves: shortly after typing stops, and before anything else
 * happens. `flush` lets the rest of the app wait for that.
 */
export function InterpretationView(props: {
  interpretation: Interpretation;
  snap: Snapshot;
  run: Run;
  flush: RefObject<(() => Promise<boolean>) | null>;
  insert: RefObject<Insert | null>;
  onSnap: (snap: Snapshot) => void;
  onDeleted: () => void;
  onOpen: (target: Target) => void;
  onOpenPassage: (source: string, at: number, coder: string) => void;
  onExport: () => void;
  /** Something to point out in the text. */
  spot?: { start: number; end: number };
}) {
  const { interpretation: stored, snap, run, flush, onSnap } = props;
  const { id } = stored;
  const [start] = useState(() => {
    const now = shownVersion(stored, snap);
    return { ...now, text: shown(now.text) };
  });
  const [title, setTitle] = useState(start.title);
  const [text, setText] = useState(start.text);
  const [saved, setSaved] = useState(true);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [reading, setReading] = useState<HistoryEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const columns = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const measure = () => setWide(columns.current!.clientWidth >= ROOM_BESIDE);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(columns.current!);
    return () => observer.disconnect();
  }, []);

  // What is on screen, and what the screen was last known to match when saved.
  const now = useRef({ title: start.title, text: start.text });
  const base = useRef<Before>(start);
  const latest = useRef(snap);
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** Put a stored version on screen, unless that only changes the last newline. */
  const load = useCallback((version: Before) => {
    const text = same(now.current.text, version.text) ? now.current.text : shown(version.text);
    now.current = { title: version.title, text };
    base.current = { ...version, text };
    setTitle(version.title);
    setText(text);
    setSaved(true);
  }, []);

  /**
   * Do something once everything typed so far has been saved. With `adopt`, what
   * is being typed continues the text as it is after that.
   */
  const then = useCallback((work: () => Promise<Snapshot | undefined>, adopt = true): Promise<boolean> => {
    clearTimeout(timer.current);
    // One at a time, each starting from what the previous one saved.
    saving.current = saving.current.then(async () => {
      const mine = { title: now.current.title.trim() || base.current.title, text: now.current.text };
      const { heads: seen, ...before } = base.current;
      if (mine.title !== before.title || mine.text !== before.text) {
        const done = await run(() => api.updateInterpretation(id, { ...before, ...mine }, before, seen));
        if (!done) return false;
        const [heads, next] = done;
        latest.current = next;
        base.current = { ...before, ...mine, heads };
        const kept = next.interpretations.find((i) => i.id === id);
        const idle = now.current.text === mine.text && now.current.title.trim() === mine.title;
        // Nothing typed meanwhile, so show what is stored: a colleague's work may be in it.
        if (kept && idle) load(shownVersion(kept, next, heads.text));
        onSnap(next);
      }
      const after = await work();
      if (after) {
        latest.current = after;
        const kept = after.interpretations.find((i) => i.id === id);
        if (kept) {
          const version = shownVersion(kept, after, textHeads(base.current));
          const typed = now.current.text !== base.current.text || now.current.title !== base.current.title;
          if (!typed) load(version);
          else if (adopt) base.current = { ...base.current, heads: version.heads };
        }
        onSnap(after);
      }
      return true;
    });
    return saving.current;
  }, [load, id, onSnap, run]);
  const save = useCallback(() => then(async () => undefined), [then]);

  useEffect(() => {
    flush.current = save;
    return () => {
      flush.current = null;
      void save();
    };
  }, [flush, save]);

  // A colleague's work arrived while nothing was being typed.
  useEffect(() => {
    if (snap.revision < latest.current.revision) return;
    latest.current = snap;
    const { title: t, text: x } = now.current;
    if (t !== base.current.title || x !== base.current.text) return;
    load(shownVersion(stored, snap, textHeads(base.current)));
  }, [load, stored, snap]);

  const isPrivate = snap.private.includes(id);
  const canChoose = isPrivate || snap.unsent.includes(id);
  const decision = decisionOn(snap, id, "text");
  const short = snap.decisions.filter((d) => d.item === id && d.field !== "text");
  const current = shownVersion(stored, snap, textHeads(base.current)).heads.text?.[0];
  // It is asked for at the top, but is below the text.
  const below = useRef<HTMLElement>(null);
  const looking = history !== null;
  useEffect(() => {
    if (looking) below.current?.scrollIntoView({ block: "nearest" });
  }, [looking]);
  const others = snap.evidence.some((e) => e.interpretation === id && e.coder !== snap.me);
  /** Settle the texts, after saving what was being typed in one of them. */
  const settle = (value: (now: NonNullable<typeof decision>) => string | null) =>
    then(() =>
      run(async () => {
        const now = decisionOn(latest.current, id, "text");
        if (!now) throw new Error("That has been settled in the meantime.");
        return api.decide(now, value(now));
      }),
    );
  const edit = (change: { title?: string; text?: string }) => {
    now.current = { ...now.current, ...change };
    if (change.title !== undefined) setTitle(change.title);
    if (change.text !== undefined) setText(change.text);
    setSaved(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 1500);
  };

  return (
    <div className="writing interpretation">
      {stored.kept && <KeptCard id={id} what="interpretation" kept={stored.kept} snap={snap} run={run} onSnap={onSnap} />}
      {short.map((d) => (
        <DecisionCard key={d.field} decision={d} snap={snap} onSnap={onSnap} />
      ))}
      <div className="heading">
        <TitleField
          id="title"
          disabled={short.some((d) => d.field === "title")}
          value={title}
          onChange={(title) => edit({ title })}
          onBlur={() => void save()}
        />
        <span className="hint" role="status">
          {saved ? "Saved" : "Saving…"}
        </span>
        <Menu id="interpretation-menu" label="…" name="More for this interpretation">
          <button
            onClick={() =>
              history
                ? setHistory(null)
                : run(async () => {
                    await save();
                    setHistory(await api.history(id));
                  })
            }
          >
            {history ? "Hide history" : "Show history"}
          </button>
          <button id="export-this" onClick={() => void save().then((ok) => ok && props.onExport())}>
            Export to Word…
          </button>
          {!others && <button onClick={() => setDeleting(true)}>Delete…</button>}
        </Menu>
      </div>
      <div className="privacy">
        {canChoose && (
          <label className="check">
            <input
              id="private"
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => {
                const { checked } = e.target;
                void then(() => run(() => api.setPrivate(id, checked)));
              }}
            />
            <span>Private</span>
          </label>
        )}
        <span className="hint">
          Started by {snap.coders.find((c) => c.id === stored.created_by)?.name ?? "someone"},{" "}
          {when(stored.created_at)}.{" "}
          {isPrivate
            ? "It and the passages linked to it are only on this computer, and never shared. Back up the project to keep a copy."
            : canChoose
              ? "Once you share, everyone in the project can read and edit it, and read its earlier versions. After that it can't be made private."
              : "Everyone in the project can read and edit it."}
        </span>
        <FolderChoice item={stored} holds="interpretations" snap={snap} run={run} onSnap={onSnap} />
      </div>
      {decision && (
        <section className="conflict" id="versions">
          <p>
            <strong>There are {decision.versions.length} versions of this text.</strong> You can keep
            writing in the one you see, and settle it now or later. All of them stay in the history.
          </p>
          <div className="tabs" role="tablist">
            {decision.versions.map((v) => (
              <button
                key={v.ids[0]}
                role="tab"
                aria-selected={v.ids[0] === current}
                onClick={() =>
                  then(async () => {
                    base.current = { ...base.current, heads: { ...base.current.heads, text: v.ids } };
                    now.current = { ...now.current, text: base.current.text };
                    return latest.current;
                  })
                }
              >
                {whose(snap, v)}
              </button>
            ))}
          </div>
          <div className="row">
            <button id="keep-this" onClick={() => settle(() => now.current.text)}>
              Keep only this version
            </button>
            {decision.all !== null && (
              <button id="keep-all" onClick={() => settle((d) => d.all)}>
                Keep all, one after the other where they differ
              </button>
            )}
          </div>
        </section>
      )}
      <div className={wide ? "columns wide" : "columns"} ref={columns}>
        <div className="about">
          <TextEditor
            insert={props.insert}
            text={text}
            names={snap}
            onChange={(text) => edit({ text })}
            onBlur={() => void save()}
            onOpen={props.onOpen}
            spot={props.spot}
          />
          {text === "" && (
            <div className="row">
              <FromFile run={run} onText={(text) => (edit({ text }), void save())} />
            </div>
          )}
          <MentionedIn
            by={mentionedIn(snap.interpretations, "interpretation", id)}
            onOpen={(id) => props.onOpen({ kind: "interpretation", id })}
          />
        </div>
        <section className="evidence own" aria-label="Passages">
          <h2>Passages</h2>
          <EvidenceFor {...props} />
        </section>
      </div>
      {history && (
        <section className="earlier" ref={below}>
          <div className="row">
            <h2>History</h2>
            <span className="spacer" />
            <button onClick={() => setHistory(null)}>Hide</button>
          </div>
          <HistoryList entries={history} onRead={setReading} />
        </section>
      )}
      {reading && (
        <Dialog title={`The text on ${when(reading.at)}`} onClose={() => setReading(null)}>
          <p className="hint">As {reading.author} left it.</p>
          <ReadText text={reading.text ?? ""} names={snap} />
          <div className="actions">
            <button onClick={() => setReading(null)}>Close</button>
            <button
              className="primary"
              id="put-back"
              disabled={same(text, reading.text ?? "")}
              onClick={() => {
                setReading(null);
                void run(async () => {
                  // What is there now becomes an earlier version itself.
                  if (!(await save())) return;
                  edit({ text: shown(reading.text ?? "") });
                  await save();
                  setHistory(await api.history(id));
                });
              }}
            >
              Go on with this text
            </button>
          </div>
        </Dialog>
      )}
      {deleting && (
        <Dialog title={`Delete “${stored.title}”?`} onClose={() => setDeleting(false)}>
          <p>
            {canChoose
              ? "Nobody else has it, so it will be gone for good, with its earlier versions. Only backups you made still have it."
              : "It disappears for everyone once you share. Its text stays in the project's history."}
          </p>
          <div className="actions">
            <button onClick={() => setDeleting(false)}>Keep it</button>
            <button
              className="danger"
              onClick={() =>
                run(async () => {
                  // Finish saving first, so nothing tries to save it afterwards.
                  await save();
                  const next = await api.deleteInterpretation(id);
                  props.onDeleted();
                  onSnap(next);
                })
              }
            >
              Delete interpretation
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

interface Linked {
  interpretation: Interpretation;
  snap: Snapshot;
  run: Run;
  onSnap: (snap: Snapshot) => void;
  onOpen: (target: Target) => void;
  onOpenPassage: (source: string, at: number, coder: string) => void;
}

/** The passages linked to an interpretation: always everyone's, so that no challenge is overlooked. */
function EvidenceFor(props: Linked) {
  const { interpretation, snap } = props;
  const all = snap.evidence.filter((e) => e.interpretation === interpretation.id);
  const item = (e: Evidence) => {
    const source = snap.sources.find((s) => s.id === e.source);
    return (
      <li
        key={e.id}
        draggable={source !== undefined}
        title={source && "Drag it into the text to quote it"}
        onDragStart={(d) => source && dragPassage(d, quoteBlock(e.quote, source, e.start, e.end))}
      >
        <button onClick={() => props.onOpenPassage(e.source, e.start, e.coder)}>
          <q>{e.quote}</q>
          <small>
            {source ? placeName(source, e.start) : "Unknown"}, added by{" "}
            {snap.coders.find((c) => c.id === e.coder)?.name ?? "Unknown"}, {when(e.created_at)}
          </small>
        </button>
        {e.why && <p>{e.why}</p>}
        {e.coder === snap.me && <RemoveEvidence {...props} id={e.id} />}
      </li>
    );
  };
  return (
    <>
      {all.length === 0 && (
        <p className="hint">
          No passages yet. Select words in a source and choose “Interpret…”.
        </p>
      )}
      {(Object.keys(BEARINGS) as Bearing[]).map((bearing) => {
        const here = all.filter((e) => e.bearing === bearing);
        if (here.length === 0) return null;
        return (
          <div key={bearing} className={bearing}>
            <h3>
              <span className="sign" aria-hidden="true">{BEARING_SIGNS[bearing]}</span> {BEARINGS[bearing]}
            </h3>
            <ul className="passages">{here.map(item)}</ul>
          </div>
        );
      })}
    </>
  );
}

export function RemoveEvidence(props: { id: string; run: Run; onSnap: (snap: Snapshot) => void }) {
  return (
    <button
      className="remove"
      onClick={async () => {
        const next = await props.run(() => api.removeEvidence(props.id));
        if (next) props.onSnap(next);
      }}
    >
      Unlink
    </button>
  );
}

/** What was typed but not added yet is kept as this. */
const NEW = "new";

/** Write down a new interpretation. */
export function NewInterpretation(props: {
  snap: Snapshot;
  run: Run;
  onAdded: (id: string, snap: Snapshot) => void;
  onCancel: () => void;
}) {
  const [{ written, isPrivate }, setDraft] = useState(
    () => recall(NEW, { written: "", isPrivate: false }) ?? { written: "", isPrivate: false },
  );
  const [busy, setBusy] = useState(false);
  const edit = (change: { written?: string; isPrivate?: boolean }) => {
    const next = { written, isPrivate, ...change };
    remember(NEW, next.written.trim() ? next : null);
    setDraft(next);
  };
  return (
    <form
      className="new-interpretation"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const { title, text } = titled(written);
        const added = await props.run(() => api.addInterpretation(title, text, isPrivate));
        setBusy(false);
        if (!added) return;
        remember(NEW, null);
        props.onAdded(...added);
      }}
    >
      <h2>New interpretation</h2>
      <label className="field">
        Interpretation
        <textarea
          id="new-interpretation"
          rows={5}
          autoFocus
          placeholder="The first line becomes the title."
          value={written}
          onChange={(e) => edit({ written: e.target.value })}
        />
        <small>{HINT}</small>
      </label>
      <PrivateChoice checked={isPrivate} onChange={(isPrivate) => edit({ isPrivate })} />
      <div className="row">
        <button className="primary" id="add-interpretation" disabled={busy || !written.trim()}>
          Add interpretation
        </button>
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
