import { useState } from "react";
import type { Run } from "./App";
import { api, type Evidence, type Snapshot } from "./api";
import { titled } from "./interpret";
import { RemoveEvidence } from "./InterpretationView";
import { recall, remember } from "./typed";
import { when } from "./ui";

/** A passage being read, in code points. */
export interface Passage {
  start: number;
  end: number;
  quote: string;
}

interface Common {
  snap: Snapshot;
  run: Run;
  onSnap: (snap: Snapshot) => void;
}

/** What people make of a passage, and room to add to that. */
export function PassagePanel(
  props: Common & {
    source: string;
    passage: Passage;
    evidence: Evidence[];
    /** Writing an interpretation of it. */
    adding: boolean;
    onAdding: (adding: boolean) => void;
    onOpen: (id: string) => void;
  },
) {
  const { evidence, adding, onAdding, passage, snap } = props;
  return (
    <section className="about-passage">
      <q>{passage.quote}</q>
      {adding ? (
        <InterpretForm {...props} onDone={() => onAdding(false)} />
      ) : (
        <div className="row">
          <button id="interpret-this" onClick={() => onAdding(true)}>Add to interpretation</button>
        </div>
      )}
      {evidence.length > 0 && <h2>Interpretations</h2>}
      <ul className="interpreted">
        {evidence.map((e) => {
          const about = snap.interpretations.find((i) => i.id === e.interpretation);
          return (
            <li key={e.id}>
              <button className="link" onClick={() => props.onOpen(e.interpretation)}>
                {about?.title ?? "Unknown interpretation"}
              </button>
              {(e.start !== passage.start || e.end !== passage.end) && <q>{e.quote}</q>}
              {e.why && <p>{e.why}</p>}
              <small>
                {snap.coders.find((c) => c.id === e.coder)?.name ?? "Unknown"}, {when(e.created_at)}
              </small>
              {e.coder === snap.me && <RemoveEvidence {...props} id={e.id} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface Draft {
  /** Empty for a new interpretation. */
  target: string;
  written: string;
  isPrivate: boolean;
  why: string;
}
const EMPTY: Draft = { target: "", written: "", isPrivate: false, why: "" };

/** Link a passage to an interpretation: a new one, or one that is there already. */
function InterpretForm(props: Common & { source: string; passage: Passage; onDone: () => void }) {
  const { source, passage, snap, run, onSnap } = props;
  const key = `passage:${source}:${passage.start}-${passage.end}`;
  const [draft, setDraft] = useState<Draft>(() => recall(key, EMPTY) ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const edit = (change: Partial<Draft>) => {
    const next = { ...draft, ...change };
    // So that looking at another passage doesn't lose it.
    remember(key, next.written.trim() || next.why.trim() || next.target ? next : null);
    setDraft(next);
  };
  const { target, written, isPrivate, why } = draft;
  const existing = snap.interpretations;
  return (
    <form
      className="interpret-form"
      ref={(form) => form?.scrollIntoView({ block: "nearest" })}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const next = await run(async () => {
          let id = target;
          if (!id) {
            const { title, text } = titled(written);
            const [added, after] = await api.addInterpretation(title, text, isPrivate);
            // It exists now, so trying again mustn't add another.
            edit({ target: added, written: "" });
            onSnap(after);
            id = added;
          }
          return api.addEvidence(id, source, passage.start, passage.end, passage.quote, why);
        });
        setBusy(false);
        if (!next) return;
        remember(key, null);
        onSnap(next);
        props.onDone();
      }}
    >
      <h2>Add to interpretation</h2>
      {existing.length > 0 && (
        <select
          id="interpret-as"
          aria-label="Which interpretation"
          value={target}
          onChange={(e) => edit({ target: e.target.value })}
        >
          <option value="">New interpretation</option>
          <optgroup label="Add it to">
            {existing.map((i) => (
              <option key={i.id} value={i.id}>
                {i.title}
              </option>
            ))}
          </optgroup>
        </select>
      )}
      {target === "" && (
        <>
          <textarea
            id="interpret"
            rows={5}
            aria-label="Interpretation"
            placeholder="The first line becomes the title."
            value={written}
            onChange={(e) => edit({ written: e.target.value })}
          />
          <PrivateChoice checked={isPrivate} onChange={(isPrivate) => edit({ isPrivate })} />
        </>
      )}
      <textarea
        id="evidence-why"
        rows={2}
        aria-label="Comment"
        placeholder="Comment (optional)"
        value={why}
        onChange={(e) => edit({ why: e.target.value })}
      />
      <div className="row">
        <button className="primary" id="add-evidence" disabled={busy || (!target && !written.trim())}>
          Add
        </button>
        <button type="button" onClick={props.onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function PrivateChoice(props: { checked: boolean; onChange: (isPrivate: boolean) => void }) {
  return (
    <label className="check">
      <input
        className="keep-private"
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>Private: stays on this computer</span>
    </label>
  );
}
