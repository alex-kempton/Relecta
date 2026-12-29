import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { api, problem, type Step } from "./api";
import { Dialog } from "./ui";

function describe(s: Step): string {
  if (s.step === "started") return "Ready, and looking for the other device";
  if (s.step === "found") return `Found the other device after ${s.seconds.toFixed(1)} seconds`;
  if (s.step === "connected") {
    // What Apple calls the way that AirDrop uses too.
    const way = /^(awdl|llw)/.test(s.route) ? "directly, without a shared network" : "over a network or cable";
    return `Connected ${way} (${s.route}) after ${s.seconds.toFixed(1)} seconds`;
  }
  if (s.step === "message") return `The other device says: “${s.text}”`;
  if (s.step === "speed") {
    return `Speed: ${s.megabytes_per_second.toFixed(1)} MB per second, ${s.round_trip_ms.toFixed(0)} ms back and forth`;
  }
  if (s.step === "done") return "It worked";
  return s.last ? s.what : `${s.what} Trying again.`;
}

/** Try out whether this device and another near it can connect directly. Uses no research data. */
export function Nearby(props: { onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  useEffect(() => {
    const listening = listen<Step>("nearby", ({ payload }) => {
      // The same trouble again and again is told once.
      setSteps((all) => (JSON.stringify(all.at(-1)) === JSON.stringify(payload) ? all : [...all, payload]));
    });
    return () => {
      void listening.then((stop) => stop());
      void api.stopNearby();
    };
  }, []);

  const begin = async (code: string | null) => {
    setSteps([]);
    setShown(null);
    setTrying(true);
    try {
      const used = await api.tryNearby(code);
      if (code === null) setShown(used);
    } catch (e) {
      setSteps([{ step: "trouble", what: problem(e), last: true }]);
    }
  };
  const last = steps.at(-1);
  const over = last?.step === "done" || (last?.step === "trouble" && last.last);

  return (
    <Dialog title="Try a direct connection" onClose={props.onClose}>
      <p>
        This is a trial between a Mac and an iPad that are near each other. It sends a greeting and some made-up data,
        and nothing from your projects. Turn on Wi-Fi and Bluetooth on both.
        While this window is trying, others on the same network can see this device’s name, as with a shared printer.
      </p>
      <div className="nearby">
        <button id="show-code" className={trying ? undefined : "primary"} onClick={() => begin(null)}>
          {shown ? "Show a new code" : "On the first device: show a code"}
        </button>
        {shown && <output id="nearby-code">{shown}</output>}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void begin(typed);
          }}
        >
          <input
            id="type-code"
            aria-label="Code from the first device"
            placeholder="On the second device: type that code"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <button disabled={!typed.trim()}>Connect</button>
        </form>
      </div>
      {trying && (
        <ol id="nearby-steps" className="nearby-steps" aria-live="polite">
          {steps.map((s, i) => (
            <li key={i} data-step={s.step}>{describe(s)}</li>
          ))}
          {!over && (
            <li className="hint">
              Waiting… If nothing happens within half a minute, check the code, and allow Relecta in Settings, Privacy &amp;
              Security, Local Network on both.
            </li>
          )}
        </ol>
      )}
      <div className="actions">
        <button id="nearby-close" onClick={props.onClose}>Close</button>
      </div>
    </Dialog>
  );
}
