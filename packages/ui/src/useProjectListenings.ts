import { useEffect, useState } from "react";
import { readProjectFoundAddresses, type ProjectFoundAddress, type ProjectListenings, type ProjectLocalServer } from "@thinnytt/shared";
import { api } from "./api";

/** How long the list of the projects waits before reading the servers of the projects again. */
export const LISTENINGS_READ_MS = 5000;

/** What one answer of the daemon says of the folders, by id of the project: both are there once the answer is read. */
export type ProjectListeningsAnswer = {
  servers: Record<string, ProjectLocalServer[]>;
  found: Record<string, ProjectFoundAddress[]>;
};

/** What the list knows of the folders of the projects, as `useProjectListenings` reads it. */
export interface ProjectListeningsRead {
  /** The servers of the last answer of the daemon, by id of the project. Null before the first one. */
  servers: Record<string, ProjectLocalServer[]> | null;
  /** The addresses the folders declare in the last answer of the daemon, by id of the project. Null before the first one. */
  found: Record<string, ProjectFoundAddress[]> | null;
  /** Why the daemon could not be read. Null while it can. */
  error: string | null;
}

const EMPTY: ProjectListeningsRead = { servers: null, found: null, error: null };

/**
 * What the daemon answered, kept for what reads as such: a project is given the servers and the
 * addresses its entry holds when they are a list. A daemon older than the addresses declares none.
 */
export function readListenings(answer: ProjectListenings): ProjectListeningsAnswer {
  const servers: Record<string, ProjectLocalServer[]> = {};
  for (const [id, list] of Object.entries(answer.servers ?? {})) {
    if (Array.isArray(list)) servers[id] = list;
  }
  const found: Record<string, ProjectFoundAddress[]> = {};
  for (const [id, list] of Object.entries(answer.found ?? {})) {
    const addresses = readProjectFoundAddresses(list);
    if (addresses.length > 0) found[id] = addresses;
  }
  return { servers, found };
}

/**
 * Applies what one reading gave: an answer replaces what was known and clears a failure; a failure
 * keeps what was known and says itself, so the servers already read stay on their cards.
 */
export function landedListenings(
  prev: ProjectListeningsRead,
  answer: ProjectListeningsAnswer | null,
  failure: string | null,
): ProjectListeningsRead {
  if (answer) return { servers: answer.servers, found: answer.found, error: null };
  return { servers: prev.servers, found: prev.found, error: failure };
}

/**
 * What the folders of the projects tell, read when the list opens and again every few seconds
 * while it is shown, and at once when the console is shown again after another app (a server may
 * have started meanwhile): what listens from each one, and the addresses each one declares. One
 * reading serves the whole list, made by the daemon. Without `active`, nothing is read.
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
      let answer: ProjectListeningsAnswer | null = null;
      let failure: string | null = null;
      try {
        answer = readListenings((await api.getProjectListenings()).listenings);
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

const NO_ADDRESS: ProjectFoundAddress[] = [];

/**
 * The addresses the folder of one project declares, for its page: read once when the page opens.
 * A folder changes rarely, and the list is not read on a page (its servers are read apart). Empty
 * before the answer and without a project.
 */
export function useProjectFoundAddresses(projectId: string, active: boolean): ProjectFoundAddress[] {
  const [read, setRead] = useState<{ id: string; found: ProjectFoundAddress[] }>({ id: "", found: NO_ADDRESS });

  useEffect(() => {
    if (!projectId || !active) return;
    let live = true;
    api
      .getProjectListenings()
      .then((answer) => {
        if (live) setRead({ id: projectId, found: readListenings(answer.listenings).found[projectId] ?? NO_ADDRESS });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [projectId, active]);

  return read.id === projectId ? read.found : NO_ADDRESS;
}
