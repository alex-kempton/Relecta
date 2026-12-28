import { useRef, useState } from "react";
import { api, problem, type Access } from "./api";
import { Dialog } from "./ui";

/** Let an AI assistant from outside read the project that is open, and stop that again. */
export function AssistantDialog(props: {
  access: Access | null;
  onAccess: (access: Access | null) => void;
  onClose: () => void;
}) {
  const { access, onAccess, onClose } = props;
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<"by_program" | "by_address">("by_program");
  const [copied, setCopied] = useState<string | null>(null);
  const settings = useRef<HTMLTextAreaElement>(null);
  const attempt = async (work: () => Promise<Access | null>) => {
    setError(null);
    setCopied(null);
    try {
      onAccess(await work());
    } catch (e) {
      setError(problem(e));
    }
  };
  const alert = error && <p className="error" role="alert">{error}</p>;

  if (!access) {
    return (
      <Dialog title="Use an AI assistant" onClose={onClose}>
        <p>
          Relecta has no AI of its own. An assistant that you use already, such as Claude Desktop, can read this
          project and suggest codes. It can't change anything: a suggestion only counts once you accept it.
        </p>
        <p className="warning">
          <strong>Everything the assistant reads goes to the AI model behind it.</strong> Relecta can't control where
          that is, or what is kept there. Check that your participants' consent and your university's rules allow this.
        </p>
        <ul className="plain-list">
          <li>It can read all sources, codes and passages, and the names of everyone in this project.</li>
          <li>It can read interpretations that aren't private, also before you share them.</li>
          <li>It can't read private interpretations or unfinished field notes.</li>
          <li>The assistant's program may keep a record of what it read.</li>
        </ul>
        {alert}
        <div className="actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" id="allow-assistant" onClick={() => attempt(() => api.allowAssistant(false))}>
            Let an assistant read this project
          </button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title="An assistant can read this project" onClose={onClose}>
      <p>Until you turn it off or close the project. The next time, you turn it on again here.</p>
      <p>
        The first time, add Relecta to your assistant as an MCP server. Copy these settings to where it keeps them, and
        start it again. They are the same each time for this project.
      </p>
      <div className="tabs pages-of" role="group" aria-label="How the assistant connects">
        <button aria-pressed={kind === "by_program"} onClick={() => (setKind("by_program"), setCopied(null))}>
          It starts a program
        </button>
        <button aria-pressed={kind === "by_address"} onClick={() => (setKind("by_address"), setCopied(null))}>
          It connects to an address
        </button>
      </div>
      <p className="hint">
        {kind === "by_program"
          ? "For Claude Desktop, and most others."
          : "Also called “Streamable HTTP”. Some assistants use another word than “http” for the type."}
      </p>
      <textarea id="assistant-settings" ref={settings} aria-label="Settings" readOnly rows={12} value={access[kind]} />
      <p className="hint">Whoever has the key in here can read this project on this computer while this is on.</p>
      {alert}
      <div className="actions">
        <span className="hint spacer" role="status">{copied}</span>
        <button
          id="copy-settings"
          className="primary"
          onClick={() => {
            settings.current!.select();
            // Works in every window that shows Relecta, unlike the newer way.
            setCopied(document.execCommand("copy") ? "Copied" : "Selected. Copy it with the keyboard.");
          }}
        >
          Copy settings
        </button>
      </div>
      <div className="actions">
        <button onClick={() => attempt(() => api.allowAssistant(true))}>New key</button>
        <button id="stop-assistant" onClick={() => attempt(async () => (await api.stopAssistant(), null))}>
          Turn off
        </button>
        <button id="assistant-close" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}
