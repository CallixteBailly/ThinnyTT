import { useEffect, useState } from "react";
import type { ProjectInspection } from "@thinnytt/shared";
import { api } from "./api";

export interface ProjectInspectionRead {
  /** The last inspection read; null before the first answer of the daemon. */
  inspection: ProjectInspection | null;
  /** Why the inspection could not be read. Null when it was, and while the first one is read. */
  error: string | null;
}

/**
 * The inspection of one project, read when its tab opens and again each time `refreshKey` moves:
 * the daemon builds it from the project, its sessions, the skill base and its report. While it is
 * read again the one shown stays, so nothing blinks. Without a project, nothing is read.
 */
export function useProjectInspection(projectId: string | null, refreshKey: number): ProjectInspectionRead {
  const [inspection, setInspection] = useState<ProjectInspection | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Another project starts with a clean slate: neither the inspection nor the failure of the one before.
  useEffect(() => {
    setInspection(null);
    setError(null);
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    let current = true;
    api.getProjectInspection(projectId).then(
      (res) => {
        if (!current) return;
        setInspection(res.inspection);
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

  return { inspection, error };
}
