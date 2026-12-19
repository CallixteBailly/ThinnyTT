import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectServersView } from "@thinnytt/shared";
import { api } from "./api";
import type { ProjectServersRead } from "./components/ProjectServersBar";

/** How long the page waits before reading the servers of a project again. */
export const SERVERS_READ_MS = 5000;
/** The same, while a server ThinnyTT launched is still starting: its port is waited for. */
export const SERVERS_STARTING_READ_MS = 1500;

/** How long to wait before reading again: less while a server ThinnyTT launched is starting. */
export function nextReadDelayMs(view: ProjectServersView | null): number {
  return view?.launch?.status === "starting" ? SERVERS_STARTING_READ_MS : SERVERS_READ_MS;
}

const failureOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const refusalOf = (err: unknown): { code: string; message: string } => {
  const failure = err as { code?: unknown };
  return { code: typeof failure.code === "string" ? failure.code : "", message: failureOf(err) };
};

/** What the hook keeps: what the page shows, and the project it was read for. */
type Kept = ProjectServersRead & { id: string };

/**
 * Applies what the daemon answered to the project it was asked for. The page may have moved to
 * another project while a launch or a stop ran: that one keeps what it shows.
 */
export function landed(prev: Kept, projectId: string, patch: Partial<ProjectServersRead>): Kept {
  return prev.id === projectId ? { ...prev, ...patch } : prev;
}

export interface ProjectServersHandle extends ProjectServersRead {
  /** Launches the command ThinnyTT proposes, or the script named by its name. */
  launch: (script?: string) => void;
  /** Stops the server ThinnyTT launched for this project. */
  stop: () => void;
}

const EMPTY: ProjectServersRead = { view: null, error: null, busy: null, refusal: null };

/**
 * The local servers of one project, read when its page opens and again every few seconds while it
 * stays open (sooner while a server ThinnyTT launched is starting). Without a project, or while
 * `active` is false (no bar is drawn), nothing is read.
 */
export function useProjectServers(projectId: string, active: boolean = true): ProjectServersHandle {
  const [read, setRead] = useState<Kept>({ id: "", ...EMPTY });
  const [round, setRound] = useState(0);

  // Another project starts with a clean slate, on the first frame that shows it.
  const current = read.id === projectId ? read : { id: projectId, ...EMPTY };
  if (current !== read) setRead(current);
  const latest = useRef<ProjectServersView | null>(null);
  latest.current = current.view;

  useEffect(() => {
    if (!projectId || !active) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      let next: ProjectServersView | null = null;
      try {
        next = (await api.getProjectServers(projectId)).view;
      } catch (err) {
        // What was known is kept: a reading that fails says so beside it.
        if (live) setRead((prev) => (prev.id === projectId ? { ...prev, error: failureOf(err) } : prev));
      }
      if (!live) return;
      if (next) setRead((prev) => (prev.id === projectId ? { ...prev, view: next, error: null } : prev));
      timer = setTimeout(() => void tick(), nextReadDelayMs(next ?? latest.current));
    };
    void tick();
    return () => {
      live = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [projectId, active, round]);

  const launch = useCallback(
    (script?: string) => {
      setRead((prev) => landed(prev, projectId, { busy: "launch", refusal: null }));
      api.launchProjectServer(projectId, script).then(
        (res) => {
          setRead((prev) => landed(prev, projectId, { view: res.view, error: null, busy: null }));
          setRound((n) => n + 1);
        },
        (err: unknown) => {
          setRead((prev) => landed(prev, projectId, { busy: null, refusal: refusalOf(err) }));
        },
      );
    },
    [projectId],
  );

  const stop = useCallback(() => {
    setRead((prev) => landed(prev, projectId, { busy: "stop", refusal: null }));
    api.stopProjectServer(projectId).then(
      (res) => {
        setRead((prev) => landed(prev, projectId, { view: res.view, error: null, busy: null }));
        setRound((n) => n + 1);
      },
      (err: unknown) => {
        setRead((prev) => landed(prev, projectId, { busy: null, refusal: refusalOf(err) }));
      },
    );
  }, [projectId]);

  return { view: current.view, error: current.error, busy: current.busy, refusal: current.refusal, launch, stop };
}
