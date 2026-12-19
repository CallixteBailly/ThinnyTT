import { useEffect, useRef, useState } from "react";
import type { TtsStatus } from "@thinnytt/shared";
import { api } from "../../api";

/**
 * The state of the voice engine, read from the daemon once when the tab Voix opens. While the
 * engine installs, the read repeats every 2 s, otherwise every 15 s. A read that fails keeps
 * the last status and the chain goes on; nothing is read after the tab closed.
 */
export function useTtsStatus(): {
  /** What the daemon says of the engine; null until it answered. */
  status: TtsStatus | null;
  /** Reads the daemon once, at once, and answers what it said. */
  reload: () => Promise<TtsStatus>;
} {
  const [status, setStatus] = useState<TtsStatus | null>(null);
  // The last status the daemon gave: it alone decides the pace of the chain.
  const last = useRef<TtsStatus | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const pace = () => (last.current?.installing ? 2000 : 15000);

    const schedule = () => {
      timer = setTimeout(() => {
        void read();
      }, pace());
    };

    const read = async () => {
      try {
        const next = await api.getTtsStatus();
        if (!active) return;
        last.current = next;
        setStatus(next);
      } catch {
        // The daemon did not answer: the last status stays, the chain goes on.
      }
      if (active) schedule();
    };

    void read();

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const reload = async (): Promise<TtsStatus> => {
    const next = await api.getTtsStatus();
    last.current = next;
    setStatus(next);
    return next;
  };

  return { status, reload };
}
