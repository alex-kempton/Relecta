import { useCallback, useEffect, useRef, useState } from "react";
import type { Run } from "./App";
import { api } from "./api";

const OFF = "no-update-check";

export interface Updates {
  /** Whether Relecta looks by itself when it opens. */
  auto: boolean;
  setAuto: (on: boolean) => void;
  /** What looking led to. */
  found: "nothing yet" | "looking" | "newest" | "failed" | { version: string };
  look: () => void;
  /** How many percent have arrived, while installing. */
  installing: number | null;
  install: () => void;
}

/** New versions of Relecta. Null where it can't update itself, such as on iPad. */
export function useUpdates(possible: boolean, run: Run): Updates | null {
  const [auto, setAuto] = useState(() => localStorage.getItem(OFF) === null);
  const [found, setFound] = useState<Updates["found"]>("nothing yet");
  const [installing, setInstalling] = useState<number | null>(null);
  const looked = useRef(false);

  const look = useCallback(async () => {
    setFound("looking");
    try {
      const version = await api.findUpdate();
      setFound(version ? { version } : "newest");
    } catch {
      setFound("failed");
    }
  }, []);

  // Once, when the app opens. Being offline then is nothing to complain about.
  useEffect(() => {
    if (!possible || looked.current) return;
    looked.current = true;
    if (auto) void look();
  }, [possible, auto, look]);

  if (!possible) return null;
  return {
    auto,
    setAuto: (on) => {
      if (on) localStorage.removeItem(OFF);
      else localStorage.setItem(OFF, "1");
      setAuto(on);
    },
    found,
    look: () => void look(),
    installing,
    install: async () => {
      setInstalling(0);
      // If it works, Relecta starts anew.
      await run(() => api.installUpdate(setInstalling));
      setInstalling(null);
    },
  };
}
