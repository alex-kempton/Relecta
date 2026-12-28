import { useState } from "react";
import type { Run } from "./App";
import { api, type Proposed, type Snapshot, type Suggestion } from "./api";
import { flatten, nextColour } from "./CodeTree";
import { placeName } from "./links";
import { Dialog } from "./ui";

interface Common {
  snap: Snapshot;
  run: Run;
  onSnap: (snap: Snapshot) => void;
}

export const suggested = (snap: Snapshot) => snap.suggestions.length + snap.proposed.length;

/** What an AI assistant suggested, for a person to decide about. */
export function Suggestions(
  props: Common & { hidden: boolean; onHide: (hidden: boolean) => void; onOpen: (s: Suggestion) => void },
) {
  const { snap, run, onSnap, onOpen } = props;
  /** About to accept or reject everything for a source. */
  const [asking, setAsking] = useState<{ source: string; accept: boolean } | null>(null);
  const [left, setLeft] = useState(0);
  const codes = new Map(snap.codes.map((c) => [c.id, c]));
  const names = new Map(snap.proposed.map((p) => [p.id, p.name]));
  const sources = snap.sources.filter((s) => snap.suggestions.some((x) => x.source === s.id));
  const about = asking && snap.suggestions.filter((s) => s.source === asking.source);
  const usable = about?.filter((s) => s.code).length ?? 0;

  const all = async () => {
    if (!asking || !about) return;
    const ids = about.map((s) => s.id);
    const done = await run(async (): Promise<[number, Snapshot]> =>
      asking.accept ? api.acceptSuggestions(ids) : [0, await api.rejectSuggestions(ids)],
    );
    setAsking(null);
    if (done) {
      setLeft(done[0]);
      onSnap(done[1]);
    }
  };

  return (
    <div className="code-view suggestions">
      <h1>Suggested by an AI</h1>
      <p>
        These aren't codings yet, and only you can see them. What you accept becomes your own coding, and keeps a small
        note that an AI suggested it.
      </p>
      <label className="check">
        <input id="hide-suggestions" type="checkbox" checked={props.hidden} onChange={(e) => props.onHide(e.target.checked)} />
        Don't show them on the pages
      </label>

      {snap.proposed.length > 0 && (
        <section>
          <h2>New codes</h2>
          <p className="hint">
            Many passages under one new code may mean that your codebook lacks something. Or that it is too broad.
          </p>
          {snap.proposed.map((p) => (
            <ProposedCode key={p.id} proposed={p} {...props} />
          ))}
        </section>
      )}

      {left > 0 && (
        <p className="warning" role="status">
          {left === 1 ? "1 passage was" : `${left} passages were`} left out, because the code is still only suggested.
          Decide about the code first.
        </p>
      )}
      {sources.map((source) => {
        const here = snap.suggestions.filter((s) => s.source === source.id);
        return (
          <section key={source.id} className="from-source">
            <div className="section-head">
              <h2>{source.title}</h2>
              <button onClick={() => setAsking({ source: source.id, accept: true })}>Accept all…</button>
              <button onClick={() => setAsking({ source: source.id, accept: false })}>Reject all…</button>
            </div>
            <ul className="passages">
              {here.map((s) => (
                <li key={s.id} className="suggestion">
                  <Passage suggestion={s} snap={snap} onOpen={onOpen} />
                  <Decide {...props} suggestion={s} code={(s.code && codes.get(s.code)?.name) ?? names.get(s.proposed ?? "")} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {suggested(snap) === 0 && <p className="hint">Nothing is waiting for you.</p>}

      {snap.rejected_codes.length > 0 && (
        <details>
          <summary>Codes you rejected</summary>
          <p className="hint">The assistant is told not to suggest these again.</p>
          <ul className="plain-list">
            {snap.rejected_codes.map((r) => (
              <li key={r.id} className="row">
                <span>
                  {r.name}
                  {r.instead && codes.has(r.instead) && <small> (you use “{codes.get(r.instead)!.name}”)</small>}
                </span>
                <button
                  onClick={async () => {
                    const next = await run(() => api.forgetRejected(r.id));
                    if (next) onSnap(next);
                  }}
                >
                  Allow again
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {asking && about && (
        <Dialog title={asking.accept ? "Accept all of these?" : "Reject all of these?"} onClose={() => setAsking(null)}>
          <p>
            {asking.accept
              ? `${usable === 1 ? "1 passage gets its code" : `${usable} passages get their codes`} in your name.` +
                (usable < about.length ? " Passages with a new code that you haven't accepted are left out." : "")
              : `${about.length === 1 ? "1 passage" : `${about.length} passages`} won't be suggested with the same code again.`}
          </p>
          <div className="actions">
            <button onClick={() => setAsking(null)}>Cancel</button>
            <button id="all-now" className={asking.accept ? "primary" : "danger"} disabled={asking.accept && !usable} onClick={all}>
              {asking.accept ? "Accept all" : "Reject all"}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Passage(props: { suggestion: Suggestion; snap: Snapshot; onOpen: (s: Suggestion) => void }) {
  const { suggestion: s, snap } = props;
  const source = snap.sources.find((x) => x.id === s.source);
  return (
    <button className="passage" onClick={() => props.onOpen(s)}>
      <q>{s.quote}</q>
      <small>{source ? placeName(source, s.start) : "Unknown"}</small>
    </button>
  );
}

/** One suggested coding: its code, why, and what to do with it. */
export function Decide(
  props: Common & {
    suggestion: Suggestion;
    code: string | undefined;
    /** After accepting it. */
    onAccepted?: (snap: Snapshot) => void;
    /** Where to decide about a new code, if not here. */
    onProposed?: () => void;
  },
) {
  const { suggestion: s, run, onSnap } = props;
  return (
    <div className="decide">
      <strong>{props.code ?? "Unknown code"}</strong>
      {s.proposed && <small>New code, not accepted yet</small>}
      {s.why && <p>{s.why}</p>}
      <span className="row">
        {s.code ? (
          <button
            className="accept"
            onClick={async () => {
              const done = await run(() => api.acceptSuggestions([s.id]));
              if (!done) return;
              onSnap(done[1]);
              props.onAccepted?.(done[1]);
            }}
          >
            Accept
          </button>
        ) : (
          props.onProposed && <button onClick={props.onProposed}>Decide about the code</button>
        )}
        <button
          className="reject"
          onClick={async () => {
            const next = await run(() => api.rejectSuggestions([s.id]));
            if (next) onSnap(next);
          }}
        >
          Reject
        </button>
      </span>
    </div>
  );
}

function ProposedCode(props: Common & { proposed: Proposed; onOpen: (s: Suggestion) => void }) {
  const { proposed, snap, run, onSnap } = props;
  const [name, setName] = useState(proposed.name);
  const [definition, setDefinition] = useState(proposed.definition);
  const passages = snap.suggestions.filter((s) => s.proposed === proposed.id);
  const settle = async (work: () => Promise<Snapshot>) => {
    const next = await run(work);
    if (next) onSnap(next);
  };
  return (
    <form
      className="proposed"
      onSubmit={(e) => {
        e.preventDefault();
        void settle(async () => (await api.acceptCode(proposed.id, name, definition, nextColour(snap.codes)))[1]);
      }}
    >
      <label className="field">
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        Definition
        <textarea rows={2} value={definition} onChange={(e) => setDefinition(e.target.value)} />
      </label>
      <p>
        <small>Why no code you have fits, according to the AI</small>
        <br />
        {proposed.why}
      </p>
      {passages.length > 0 && (
        <details>
          <summary>{passages.length === 1 ? "1 passage" : `${passages.length} passages`}</summary>
          <ul className="passages">
            {passages.map((s) => (
              <li key={s.id} className="suggestion">
                <Passage suggestion={s} snap={snap} onOpen={props.onOpen} />
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="row">
        <button className="primary" disabled={!name.trim()}>
          Add this code
        </button>
        <select
          aria-label="Use one of your codes instead"
          value=""
          onChange={(e) => void settle(() => api.useCodeInstead(proposed.id, e.target.value))}
        >
          <option value="" disabled>
            Use one of yours instead…
          </option>
          {flatten(snap.codes).map(({ code, depth }) => (
            <option key={code.id} value={code.id}>
              {"\u00a0\u00a0".repeat(depth) + code.name}
            </option>
          ))}
        </select>
        <button type="button" className="reject" onClick={() => settle(() => api.rejectCode(proposed.id))}>
          Reject
        </button>
      </div>
      <small>Its passages stay suggestions until you accept those too. If you reject the code, they go with it.</small>
    </form>
  );
}
