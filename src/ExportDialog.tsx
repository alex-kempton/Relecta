import { useState } from "react";
import { api, problem, type Snapshot } from "./api";
import { makeDocx } from "./docx";
import { inOrder, report } from "./report";
import { Dialog, PathField, when } from "./ui";

/** Make a Word document of interpretations and codes. */
export function ExportDialog(props: {
  snap: Snapshot;
  /** Just this interpretation, to begin with. */
  only: string | null;
  choosePlace: boolean;
  onClose: () => void;
}) {
  const { snap, only } = props;
  // Private ones only if someone says so.
  const usual = () => snap.interpretations.map((i) => i.id).filter((id) => (only ? id === only : !snap.private.includes(id)));
  const [chosen, setChosen] = useState(usual);
  const [passages, setPassages] = useState(true);
  const [codes, setCodes] = useState(false);
  const [path, setPath] = useState("");
  /** The save dialog has already asked about replacing a file. */
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (done !== null) {
    return (
      <Dialog title="Exported" onClose={props.onClose}>
        <p>
          Saved as “{done}”
          {props.choosePlace ? "." : ". You can find it in the Files app, under On My iPad, Relecta."}
        </p>
        <div className="actions">
          <button className="primary" id="export-close" onClick={props.onClose}>
            Close
          </button>
        </div>
      </Dialog>
    );
  }
  const all = inOrder(snap.interpretations, snap);
  const secret = chosen.filter((id) => snap.private.includes(id)).length;
  const title = chosen.length === 1 && !codes ? all.find((i) => i.id === chosen[0])?.title : undefined;
  return (
    <Dialog title="Export to Word" onClose={props.onClose}>
      <form
        id="export"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError(null);
          try {
            const document = makeDocx(report(snap, { interpretations: chosen, passages, codes }, when(new Date().toISOString())));
            setDone(await api.saveDocument(props.choosePlace ? path : null, replace, document));
          } catch (e) {
            setError(problem(e));
          }
          setBusy(false);
        }}
      >
        {all.length > 0 && (
          <fieldset className="which">
            <legend>Interpretations</legend>
            <div className="row">
              <button type="button" onClick={() => setChosen(all.map((i) => i.id).filter((id) => !snap.private.includes(id)))}>
                {snap.private.length ? "All but private ones" : "All"}
              </button>
              <button type="button" onClick={() => setChosen([])}>
                None
              </button>
            </div>
            <ul>
              {all.map((i) => (
                <li key={i.id}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={chosen.includes(i.id)}
                      onChange={(e) =>
                        setChosen(e.target.checked ? [...chosen, i.id] : chosen.filter((id) => id !== i.id))
                      }
                    />
                    <span>{i.title}</span>
                    {snap.private.includes(i.id) && <span className="tag">private</span>}
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        {all.length > 0 && (
          <label className="check">
            <input type="checkbox" id="export-passages" checked={passages} onChange={(e) => setPassages(e.target.checked)} />
            <span>With the passages linked to them, and why</span>
          </label>
        )}
        {snap.codes.length > 0 && (
          <label className="check">
            <input type="checkbox" id="export-codes" checked={codes} onChange={(e) => setCodes(e.target.checked)} />
            <span>Codes, with their definitions and passages</span>
          </label>
        )}
        <p className="warning">
          {secret > 0 && `It holds ${secret === 1 ? "a private interpretation" : `${secret} private interpretations`}. `}
          Quotes from your sources are in it. Anyone who has the file can read them, so store it where your data
          agreements allow.
        </p>
        {props.choosePlace && (
          <PathField
            id="export-path"
            label="Save as"
            choose={{ newDocument: title ?? snap.name }}
            value={path}
            onChange={(path, chosen) => {
              setPath(path);
              setReplace(chosen);
            }}
          />
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button className="primary" id="export-now" disabled={busy || (!chosen.length && !codes)}>
            {busy ? "Saving…" : "Export"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
