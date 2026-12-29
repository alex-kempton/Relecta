import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import type { Run } from "./App";
import { api, problem, type OtherDevice, type Synced } from "./api";
import { Scanner } from "./Scanner";
import { Dialog, when } from "./ui";

/** How things are with one's other device. `null` until that is known. */
export function useNearby(onChange?: () => void): [OtherDevice | null, () => void] {
  const [other, setOther] = useState<OtherDevice | null>(null);
  const look = () => void api.nearby().then(setOther, () => {});
  useEffect(() => {
    look();
    const listening = ["nearby", "arrived"].map((event) =>
      listen(event, () => {
        look();
        onChange?.();
      }),
    );
    return () => listening.forEach((l) => void l.then((stop) => stop()));
  }, [onChange]);
  return [other, look];
}

/** Whether a project is the same on both. */
export function describe(synced: Synced | null, other: OtherDevice): string {
  if (!synced) return `Not on your ${other.with}`;
  if (synced.all) return `Same on your ${other.with}`;
  return other.connected ? `Syncing with your ${other.with}…` : `Waiting for your ${other.with}`;
}

export function lastSynced(synced: Synced | null): string | null {
  return synced?.at ? `Last the same on both: ${when(synced.at)}` : null;
}

/** On the start page: connect one's other device, and copy projects from it. */
export function Nearby(props: { other: OtherDevice; run: Run; onChanged: () => void }) {
  const { other, run } = props;
  const [asking, setAsking] = useState<"pair" | "unpair" | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const does = async (work: () => Promise<void>) => {
    setBusy(true);
    await run(work);
    setBusy(false);
    props.onChanged();
  };
  const pair = (code: string | null) =>
    does(async () => {
      setWrong(null);
      await api.pair(code).catch((e) => setWrong(problem(e)));
    });
  const close = () => {
    setAsking(null);
    setWrong(null);
    if (other.pairing) void does(api.stopPairing);
  };
  const theirs = other.shows_code ? "iPad" : "computer";

  return (
    <section id="other-device">
      <h2>Your {other.with ?? "other device"}</h2>
      {other.with ? (
        <>
          <p id="other-state" role="status">
            {other.connected
              ? "Connected. Projects that are on both stay the same by themselves."
              : `Not near, or Relecta isn't open on it. Projects sync as soon as both are.`}
          </p>
          {other.trouble && <p className="warning">{other.trouble}</p>}
          {other.theirs.length > 0 && (
            <ul className="recent" id="theirs">
              {other.theirs.map((p) => (
                <li key={p.id} className="row">
                  <span className="there">
                    {p.name}
                    <small>Only on your {other.with}</small>
                  </span>
                  <button disabled={p.coming} aria-label={`Copy ${p.name} here`} onClick={() => does(() => api.copyHere(p.id))}>
                    {p.coming ? "Copying…" : "Copy here"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button id="unpair" onClick={() => setAsking("unpair")}>Disconnect…</button>
        </>
      ) : (
        <>
          <p>
            Work on the same projects on your {theirs} and on this device. They sync directly when both are near each
            other, without the internet.
          </p>
          <button id="pair" onClick={() => setAsking("pair")}>Connect your {theirs}…</button>
        </>
      )}
      {asking === "pair" && !other.with && (
        <Dialog title={`Connect your ${theirs}`} onClose={close}>
          <p>
            Only connect a device that is yours. It can copy every project on this one, except private interpretations
            and unfinished field notes. Those stay where you wrote them.
          </p>
          {other.shows_code ? (
            <>
              {other.code ? (
                <>
                  <p>Open Relecta on your iPad, choose “Connect your computer” there, and scan or type this code:</p>
                  <div className="code-to-scan">
                    {other.picture && (
                      // The empty edge is part of it.
                      <svg
                        role="img"
                        aria-label="The code below, to scan"
                        viewBox={`-4 -4 ${other.picture.size + 8} ${other.picture.size + 8}`}
                        shapeRendering="crispEdges"
                      >
                        <path d={other.picture.dots} />
                      </svg>
                    )}
                    <output id="nearby-code">{other.code}</output>
                  </div>
                  <p className="hint" role="status">Waiting for your iPad…</p>
                </>
              ) : (
                <button id="show-code" className="primary" disabled={busy} onClick={() => pair(null)}>
                  Show a code
                </button>
              )}
              <p className="hint">
                From then on, while Relecta is open, others on the same network can see that it is running here, but can’t
                connect. On a Mac they also see the Mac’s name, as with a shared printer.
              </p>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void pair(typed);
              }}
            >
              {other.can_scan && (
                <button type="button" id="scan" className="primary" disabled={busy} onClick={() => setScanning(true)}>
                  Scan the code on your computer
                </button>
              )}
              <label className="field">
                {other.can_scan ? "Or type it" : "Code that Relecta shows on your computer"}
                <input
                  id="type-code"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                />
              </label>
              <button className={other.can_scan ? undefined : "primary"} disabled={busy || !typed.trim()}>Connect</button>
              {other.pairing && <p className="hint" role="status">Looking for your computer…</p>}
            </form>
          )}
          {wrong && <p className="error" role="alert">{wrong}</p>}
          {other.trouble && <p className="warning">{other.trouble}</p>}
          {other.pairing && (
            <p className="hint">
              If nothing happens within half a minute, check the code, and that Wi-Fi is on. On a Mac and an iPad, turn on
              Bluetooth too, and allow Relecta in Settings, Privacy &amp; Security, Local Network.
            </p>
          )}
          <div className="actions">
            <button onClick={close}>Cancel</button>
          </div>
        </Dialog>
      )}
      {scanning && (
        <Scanner
          onDone={(code) => {
            setScanning(false);
            if (code === null) return;
            setTyped(code);
            void pair(code);
          }}
        />
      )}
      {asking === "unpair" && other.with && (
        <Dialog title={`Disconnect your ${other.with}?`} onClose={() => setAsking(null)}>
          <p>
            The projects stay on both devices, but no longer sync. To connect again, you need a new code.
            {!other.connected && ` Your ${other.with} isn't near, so disconnect there as well.`}
          </p>
          <div className="actions">
            <button onClick={() => setAsking(null)}>Stay connected</button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => does(api.unpair).then(() => setAsking(null))}
            >
              {busy ? "Disconnecting…" : "Disconnect"}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

/** From an open project. */
export function SyncedDialog(props: { synced: Synced | null; other: OtherDevice; canShare: boolean; onClose: () => void }) {
  const { synced, other } = props;
  const last = lastSynced(synced);
  return (
    <Dialog title={describe(synced, other)} onClose={props.onClose}>
      {last && <p id="last-synced">{last}</p>}
      <p>
        {!synced
          ? `To work on this project there too, open Relecta on your ${other.with}. On its start page, choose “Copy here” next to the project. If you have two copies of it here, only one of them syncs.`
          : synced.all
            ? "Everything is on both devices, except private interpretations and unfinished field notes. Those stay where you wrote them."
            : other.connected
              ? "The two devices are exchanging what is new."
              : `What is new here goes to your ${other.with} as soon as both are near each other and Relecta is open on both.`}
      </p>
      <p className="hint">
        {props.canShare
          ? `Work from your ${other.with} goes to colleagues when you choose Share here.`
          : `Work from here goes to colleagues when you choose Share on your ${other.with}.`}
      </p>
      {other.trouble && <p className="warning">{other.trouble}</p>}
      <div className="actions">
        <button onClick={props.onClose}>Close</button>
      </div>
    </Dialog>
  );
}
