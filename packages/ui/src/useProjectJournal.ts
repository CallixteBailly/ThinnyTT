import { useEffect, useState } from "react";
import type { ProjectJournal } from "@thinnytt/shared";
import { api } from "./api";

export interface ProjectJournalRead {
  /** The last journal read; null before the first answer of the daemon. */
  journal: ProjectJournal | null;
  /** Why the journal could not be read. Null when it was, and while the first one is read. */
  error: string | null;
}

/**
 * The journal of one project, read when it opens and again each time `refreshKey` moves: the daemon
 * builds it from the sessions, the scheduled tasks, the missions and the commits of the project.
 * While it is read again the one shown stays, so nothing blinks. Without a project, nothing is read.
 */
export function useProjectJournal(projectId: string | null, refreshKey: number): ProjectJournalRead {
  const [journal, setJournal] = useState<ProjectJournal | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Another project starts with a clean slate: neither the journal nor the failure of the one before.
  useEffect(() => {
    setJournal(null);
    setError(null);
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    let current = true;
    api.getProjectJournal(projectId).then(
      (res) => {
        if (!current) return;
        setJournal(res.journal);
        setError(null);
      },
      (err) => {
        if (current) setError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      current = false;
    };
  }, [projectId, refreshKey]);

  return { journal, error };
}
