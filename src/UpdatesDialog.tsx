import { Dialog } from "./ui";
import type { Updates } from "./updates";
import { version } from "../package.json";

/** Whether there is a newer version. Installing it is done from the start screen. */
export function UpdatesDialog(props: { updates: Updates; open: boolean; onClose: () => void }) {
  const { updates } = props;
  const { found } = updates;
  return (
    <Dialog title="Updates" onClose={props.onClose}>
      <section id="updates">
        <p role="status">
          {found === "looking" && "Looking for a new version…"}
          {found === "newest" && `You have the newest version, ${version}.`}
          {found === "failed" && "Couldn’t look. Is there an internet connection?"}
          {typeof found === "object" &&
            `Relecta ${found.version} is available. You have ${version}. ${props.open ? "Close the project to update from the start screen." : "You can update from the start screen."}`}
        </p>
        <label>
          <input type="checkbox" checked={updates.auto} onChange={(e) => updates.setAuto(e.target.checked)} />
          Look for new versions when Relecta opens
        </label>
        <small>
          This asks GitHub, which then sees this computer’s internet address, but nothing about you or your
          projects. A new version is only installed when you choose to.
        </small>
      </section>
      <div className="actions">
        {found === "failed" && <button onClick={updates.look}>Try again</button>}
        <button className="primary" id="updates-close" onClick={props.onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}
