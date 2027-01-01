import { useState } from "react";
import { About } from "./About";
import type { Run } from "./App";
import { api, type Home, type Kept, type Snapshot } from "./api";
import { describe, lastSynced, Nearby, useNearby } from "./Nearby";
import type { Updates } from "./updates";
import { Dialog, FolderAdvice, PathField } from "./ui";

/** Where earlier versions of Relecta remembered projects. They stay as they are. */
function earlier(): { path: string; name: string }[] {
  try {
    return JSON.parse(localStorage.getItem("recent-projects") ?? "[]");
  } catch {
    return [];
  }
}

type Mode = "open" | "new" | "join" | "restore";
const TABS: Record<Mode, string> = {
  open: "My projects",
  new: "New project",
  join: "Join a shared project",
  restore: "Restore a backup",
};

export function Welcome(props: {
  run: Run;
  home: Home;
  updates: Updates | null;
  /** Look for a new version now, and say what was found. */
  onCheck: () => void;
  onChanged: () => void;
  onOpen: (snap: Snapshot) => void;
}) {
  const { run, home, updates } = props;
  const [removing, setRemoving] = useState<Kept | null>(null);
  const [mode, setMode] = useState<Mode>("open");
  const [name, setName] = useState("");
  const [coder, setCoder] = useState("");
  const [folder, setFolder] = useState("");
  const [backup, setBackup] = useState("");
  const [working, setBusy] = useState(false);
  // Relecta starts anew after an update, so nothing may be opened meanwhile.
  const busy = working || (updates !== null && updates.installing !== null);
  const [about, setAbout] = useState(false);
  const [other, look] = useNearby(props.onChanged);

  const go = async (work: () => Promise<Snapshot>) => {
    setBusy(true);
    const snap = await run(work);
    setBusy(false);
    if (snap) props.onOpen(snap);
  };
  const submit = () => {
    if (mode === "new") return go(() => api.createProject(name, coder));
    if (mode === "join") return go(() => api.joinProject(folder));
    return go(() => api.restoreBackup(backup));
  };

  const projects = home.projects.filter((p) => !p.old);
  const old = [...home.projects.filter((p) => p.old), ...earlier()];
  // Everything but private and unfinished texts may be on the other device.
  const there = Boolean(other?.with && removing?.nearby?.all);
  const only = removing && (removing.private > 0 || (!there && (removing.unshared > 0 || !removing.has_folder)));
  const tabs: Mode[] = home.can_share ? ["open", "new", "join", "restore"] : ["open", "new", "restore"];

  return (
    <div className="welcome">
      <h1>Relecta</h1>
      <p>Interpret texts together. Everything stays close to its source, and every change has a history.</p>
      <p className="warning" id="own-risk">
        <strong>Use Relecta at your own risk.</strong> It is in a very early phase of development and not ready for
        production use yet, and it comes without any warranty. Don’t rely on it as the only copy of your data.
      </p>
      {updates && typeof updates.found === "object" && (
        <div id="update" role="status">
          <p>
            <strong>Relecta {updates.found.version} is available.</strong> Your projects stay as they are. Everyone who
            shares a project should use the same version, so tell your colleagues too.
          </p>
          <button className="primary" disabled={busy} onClick={updates.install}>
            {updates.installing === null
              ? "Update and restart"
              : updates.installing < 100
                ? `Downloading… ${updates.installing}%`
                : "Installing…"}
          </button>
        </div>
      )}
      <div className="tabs pages-of" role="tablist">
        {tabs.map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>
            {TABS[m]}
          </button>
        ))}
      </div>
      {mode === "open" && (
        <ul className="recent">
          {projects.map((k) => (
            <li key={k.path} className="row">
              <button disabled={busy} onClick={() => go(() => api.openProject(k.path))}>
                {k.name}
                {k.has_folder && k.unshared > 0 && <small>{k.unshared} not shared yet</small>}
                {other?.with && k.nearby && <small title={lastSynced(k.nearby) ?? undefined}>{describe(k.nearby, other)}</small>}
              </button>
              <button aria-label={`Remove ${k.name}`} onClick={() => setRemoving(k)}>
                Remove…
              </button>
            </li>
          ))}
          {projects.length === 0 && (
            <li className="hint">
              No projects yet. Start a new one{home.can_share && ", or join one that a colleague has shared"}.
            </li>
          )}
        </ul>
      )}
      {mode === "open" && other && <Nearby other={other} run={run} onChanged={look} />}
      {mode === "open" && old.length > 0 && (
        <section id="old-projects">
          <h2>From an earlier version</h2>
          <p>
            This version can't open these projects, because it stores projects differently. Nothing in
            them has been changed. To keep working on one, use the earlier version, which was called Strand.
          </p>
          <ul className="recent">
            {old.map((p) => (
              <li key={p.path}>
                {p.name}
                <small>{p.path}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
      {mode === "restore" && !home.can_share && (
        <ul className="recent">
          {home.backups.map((b) => (
            <li key={b}>
              <button disabled={busy} onClick={() => go(() => api.restoreBackup(b))}>{b}</button>
            </li>
          ))}
          {home.backups.length === 0 && (
            <li className="hint">
              No backups yet. In the Files app, put a backup in On My iPad, Relecta, and it appears here.
            </li>
          )}
        </ul>
      )}
      {(mode === "new" || mode === "join" || (mode === "restore" && home.can_share)) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {mode === "join" && (
            <PathField
              id="join-folder"
              label="Shared folder"
              hint="The folder a colleague shared with you, as OneDrive or Nextcloud shows it on this computer. Wait until it has finished arriving."
              choose="folder"
              value={folder}
              onChange={setFolder}
            />
          )}
          {mode === "join" && <FolderAdvice joining />}
          {mode === "restore" && (
            <PathField id="restore-path" label="Backup file" choose="backup" value={backup} onChange={setBackup} />
          )}
          {mode === "new" && (
            <>
              <label className="field">
                Project name
                <input value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label className="field">
                Your name, as colleagues will see it
                <input value={coder} onChange={(e) => setCoder(e.target.value)} required />
              </label>
              <small>Relecta keeps the project on this device. You choose later whether to share it.</small>
            </>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Working…" : { new: "Create project", join: "Join project", restore: "Restore project" }[mode]}
          </button>
        </form>
      )}
      {removing && (
        <Dialog title={`Remove “${removing.name}” from this device?`} onClose={() => setRemoving(null)}>
          <p className={only ? "warning" : undefined}>
            {there
              ? only
                ? `It holds private or unfinished texts that are only on this device. They will be lost for good unless you have a backup. The rest is also on your ${other?.with}.`
                : `Your work is also on your ${other?.with}, and you can copy the project from there again.`
              : !removing.has_folder
              ? removing.nearby
                ? "Not everything in it has reached your other device. What hasn't will be lost for good unless you have a backup."
                : "This project was never shared, so this is the only copy. It will be lost for good unless you have a backup."
              : only
                ? "It holds private or unfinished texts, or work you haven't shared. That will be lost for good unless you have a backup."
                : "Your work is safe in the shared folder, and you can join the project again."}
          </p>
          <div className="actions">
            <button onClick={() => setRemoving(null)}>Keep it</button>
            <button
              className="danger"
              onClick={async () => {
                await run(() => api.removeProject(removing.path));
                setRemoving(null);
                props.onChanged();
              }}
            >
              Remove project
            </button>
          </div>
        </Dialog>
      )}
      <button className="quiet" id="about" onClick={() => setAbout(true)}>
        About Relecta
      </button>
      {updates && (
        <button className="quiet" id="check-updates" onClick={props.onCheck}>
          Check for updates…
        </button>
      )}
      {about && <About onClose={() => setAbout(false)} />}
    </div>
  );
}

export function Join(props: { snap: Snapshot; run: Run; onJoin: (snap: Snapshot) => void }) {
  const [name, setName] = useState("");
  const join = async (work: () => Promise<Snapshot>) => {
    const snap = await props.run(work);
    if (snap) props.onJoin(snap);
  };
  return (
    <div className="welcome">
      <h1>{props.snap.name}</h1>
      <p>Who are you in this project? Your coding is kept separate from everyone else's.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void join(() => api.joinAsNew(name));
        }}
      >
        <label className="field">
          I'm new here. My name is
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <button className="primary">Join</button>
      </form>
      <section>
        <h2>I already work on this project, on another computer</h2>
        <ul className="recent">
          {props.snap.coders.map((c) => (
            <li key={c.id}>
              <button onClick={() => join(() => api.joinAsExisting(c.id))}>I'm {c.name}</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
