import { useCallback, useEffect, useRef, useState } from "react";

export interface ProjectRead<T> {
  /** The last answer; null before the first one. The one shown stays while it is read again. */
  data: T | null;
  error: string | null;
  /** Reads again now. */
  again: () => void;
}

/**
 * One reading for the tab of a project that is shown: on its opening, each time `refreshKey`
 * moves (at most once in `minIntervalMs`, the rest on a trailing read), and on `again()`, at
 * once whatever that interval. Another project, or no project, starts with a clean slate.
 */
export function useProjectRead<T>(
  projectId: string | null,
  refreshKey: number,
  fetcher: (id: string) => Promise<T>,
  options: { minIntervalMs?: number } = {},
): ProjectRead<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bump, setBump] = useState(0);
  const lastAt = useRef(0);
  // `again()` is an explicit ask, never delayed by the interval. The mark goes when an answer
  // lands, not when the effect runs (React runs it twice in development).
  const asked = useRef(false);
  const again = useCallback(() => {
    asked.current = true;
    setBump((value) => value + 1);
  }, []);
  const minIntervalMs = options.minIntervalMs ?? 0;

  useEffect(() => {
    if (!projectId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      lastAt.current = Date.now();
      fetcher(projectId).then(
        (value) => {
          if (!current) return;
          setData(value);
          setError(null);
          asked.current = false;
        },
        (err) => {
          asked.current = false;
          if (current) setError(err instanceof Error ? err.message : String(err));
        },
      );
    };
    const wait = asked.current ? 0 : minIntervalMs - (Date.now() - lastAt.current);
    if (wait > 0) timer = setTimeout(read, wait);
    else read();
    return () => {
      current = false;
      if (timer) clearTimeout(timer);
    };
  }, [projectId, refreshKey, bump, fetcher, minIntervalMs]);

  return { data, error, again };
}
