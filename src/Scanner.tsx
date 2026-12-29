import { cancel, Format, openAppSettings, requestPermissions, scan } from "@tauri-apps/plugin-barcode-scanner";
import { useEffect, useRef, useState } from "react";
import { problem } from "./api";

/** Scan a code with the camera of an iPad. The picture is behind the page, which is see-through
 *  meanwhile. (The scanner can also cover the page, but then there is no way to cancel.) */
export function Scanner(props: { onDone: (code: string | null) => void }) {
  const [trouble, setTrouble] = useState<{ what: string; settings: boolean } | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  const done = useRef(props.onDone);
  done.current = props.onDone;
  useEffect(() => {
    if (!box.current!.open) box.current!.showModal();
    let stopped = false;
    const look = async () => {
      if ((await requestPermissions()) !== "granted") {
        if (!stopped) setTrouble({ what: "Relecta may not use the camera. Allow it in Settings, or type the code.", settings: true });
        return;
      }
      if (stopped) return;
      document.documentElement.classList.add("scanning");
      const found = await scan({ windowed: true, formats: [Format.QRCode] });
      if (!stopped) done.current(found.content);
    };
    look().catch((e) => {
      if (stopped) return;
      document.documentElement.classList.remove("scanning");
      setTrouble({ what: `The camera didn't work (${problem(e)}). Type the code instead.`, settings: false });
    });
    return () => {
      stopped = true;
      document.documentElement.classList.remove("scanning");
      void cancel().catch(() => {});
    };
  }, []);
  return (
    <dialog
      ref={box}
      className="scanner"
      aria-label="Scan the code"
      onCancel={(e) => {
        e.preventDefault();
        props.onDone(null);
      }}
    >
      <p role="status">{trouble ? trouble.what : "Point the camera at the code on your computer."}</p>
      <div className="actions">
        {trouble?.settings && <button onClick={() => void openAppSettings().catch(() => {})}>Open Settings</button>}
        <button onClick={() => props.onDone(null)}>Cancel</button>
      </div>
    </dialog>
  );
}
