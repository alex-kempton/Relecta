import { useState } from "react";
import terms from "../ADDITIONAL-TERMS.md?raw";
import licence from "../LICENSE?raw";
import { version } from "../package.json";
import { Dialog } from "./ui";
import type { Updates } from "./updates";

/** The legal notices that the licence asks for. */
export function About(props: { updates: Updates | null; open?: boolean; onClose: () => void }) {
  const { updates } = props;
  /** By others. A long list, so only loaded when someone looks. */
  const [notices, setNotices] = useState("");
  const load = async () => {
    try {
      setNotices(await (await fetch("/notices.txt")).text());
    } catch {
      setNotices("The list couldn’t be loaded.");
    }
  };
  return (
    <Dialog title={`Relecta ${version}`} onClose={props.onClose}>
      <p>For interpreting qualitative texts together.</p>
      <p className="warning">
        <strong>Use Relecta at your own risk.</strong> It is in a very early phase of development, and it comes
        without any warranty, to the extent permitted by law.
      </p>
      <p>
        Relecta is free software. You may pass it on and change it under the GNU General Public License, version 3,
        with a few additional terms: a changed version has to say “Based on Relecta” and be clearly marked as
        different. The licence gives no right to call it Relecta.
      </p>
      {updates && (
        <section id="updates">
          <label>
            <input type="checkbox" checked={updates.auto} onChange={(e) => updates.setAuto(e.target.checked)} />
            Look for new versions when Relecta opens
          </label>
          <small>
            This asks GitHub, which then sees this computer’s internet address, but nothing about you or your
            projects. A new version is only installed when you choose to.
          </small>
          <div className="row">
            <button onClick={updates.look} disabled={updates.found === "looking" || updates.installing !== null}>
              Look now
            </button>
            <span role="status">
              {updates.found === "looking" && "Looking…"}
              {updates.found === "newest" && "You have the newest version."}
              {updates.found === "failed" && "Couldn’t look. Is there an internet connection?"}
              {typeof updates.found === "object" &&
                `Relecta ${updates.found.version} is available. ${props.open ? "Close the project to update from the start screen." : "You can update from the start screen."}`}
            </span>
          </div>
        </section>
      )}
      <details id="additional-terms">
        <summary>Additional terms</summary>
        <pre>{terms}</pre>
      </details>
      <details id="licence">
        <summary>GNU General Public License, version 3</summary>
        <pre>{licence}</pre>
      </details>
      <details id="notices" onToggle={(e) => e.currentTarget.open && !notices && void load()}>
        <summary>Libraries and fonts by others</summary>
        <pre>{notices || "Loading…"}</pre>
      </details>
      <div className="actions">
        <button className="primary" id="about-close" onClick={props.onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}
