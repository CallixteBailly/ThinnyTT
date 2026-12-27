import { useEffect, useState } from "react";
import type { ProjectLocalServer } from "@thinnytt/shared";
import { api } from "./api";

/** How long the list of the projects waits before reading the servers of the projects again. */
export const LISTENINGS_READ_MS = 5000;

/** What the list knows of the servers of the projects, as `useProjectListenings` reads it. */
export interface ProjectListeningsRead {
  /** The last answer of the daemon, by id of the project. Null before the first one. */
  servers: Record<string, ProjectLocalServer[]> | null;
  /** Why the daemon could not be read. Null while it can. */
  error: string | null;
}

const EMPTY: ProjectListeningsRead = { servers: null, error: null };

/**
 * Applies what one reading gave: an answer replaces what was known and clears a failure; a failure
 * keeps what was known and says itself, so the servers already read stay on their cards.
 */
export function landedListenings(
  prev: ProjectListeningsRead,
  answer: ProjectListeningsRead["servers"] | null,
  failure: string | null,
): ProjectListeningsRead {
  if (answer) return { servers: answer, error: null };
  return { servers: prev.servers, error: failure };
}

/**
 * What listens from the folder of every project: read when the list opens and again every few
 * seconds while it is shown, and at once when the console is shown again after another app (a
 * server may have started meanwhile). One reading serves the whole list, made by the daemon.
 * Without `active`, nothing is read.
 */
export function useProjectListenings(active: boolean): ProjectListeningsRead {
  const [read, setRead] = useState<ProjectListeningsRead>(EMPTY);

  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let reading = false;
    const tick = async () => {
      reading = true;
      let answer: Record<string, ProjectLocalServer[]> | null = null;
      let failure: string | null = null;
      try {
        answer = (await api.getProjectListenings()).listenings.servers;
      } catch (err) {
        failure = err instanceof Error ? err.message : String(err);
      }
      reading = false;
      if (!live) return;
      setRead((prev) => landedListenings(prev, answer, failure));
      timer = setTimeout(() => void tick(), LISTENINGS_READ_MS);
    };
    const onShow = () => {
      // A reading that runs answers for this one too.
      if (document.visibilityState !== "visible" || reading) return;
      if (timer !== null) clearTimeout(timer);
      void tick();
    };
    document.addEventListener("visibilitychange", onShow);
    void tick();
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onShow);
      if (timer !== null) clearTimeout(timer);
    };
  }, [active]);

  return read;
}
