import React, { useState } from "react";
import { labelColon, useLang, useT } from "../i18n";
import type { ProjectGroup } from "../projectUtils";
import { api } from "../api";
import { ProjectInspect } from "./ProjectInspect";
import { ProjectJournal } from "./ProjectJournal";
import { ProjectTable } from "./ProjectTable";
import { useProjectInspection } from "../useProjectInspection";
import { useProjectJournal } from "../useProjectJournal";

export interface ProjectViewProps {
  group: ProjectGroup;
  /** Moves each time something of the project may have changed: the journal is then read again. */
  refreshKey: number;
  streamBySession: Record<string, string>;
  retryingSessions: Record<string, boolean>;
  onSelectSession: (sessionId: string) => void;
  onNewSession: (projectId?: string, initialCwd?: string) => void;
  onRetrySession: (sessionId: string) => Promise<void>;
  onCloseSession: (sessionId: string) => Promise<void>;
  onArchiveSession: (sessionId: string) => Promise<void>;
  onReopenSession: (sessionId: string) => Promise<void>;
  /** Deletes the registered project (never offered for the no-project group). */
  onDeleteProject: (projectId: string) => void | Promise<void>;
}

type ProjectTab = "journal" | "sessions" | "inspect";

/**
 * A project open in the console of the Expert. It opens on its journal: what is done, what runs
 * and what waits, each in one line. The table of its sessions is a tab away, and its inspection
 * (summary, sessions, skills, report of architecture) a third one. A group without a registered
 * project has no journal: it keeps its table of sessions alone.
 */
export const ProjectView: React.FC<ProjectViewProps> = (props) => {
  const { group, refreshKey } = props;
  const t = useT();
  const lang = useLang();
  const project = group.project;
  const [tab, setTab] = useState<ProjectTab>("journal");
  const [regenerating, setRegenerating] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  // One move each time the report was written again: the inspection is read once more, its report with it.
  const [reportRefresh, setReportRefresh] = useState(0);
  const { journal, error } = useProjectJournal(project?.id ?? null, refreshKey);
  const { inspection, error: inspectError } = useProjectInspection(
    project?.id ?? null,
    refreshKey + reportRefresh,
  );

  /** Writes the report of architecture again, and says what failed, when it failed. */
  const regenerate = () => {
    if (!project || regenerating) return;
    setRegenerating(true);
    setReportError(null);
    api.regenerateProjectReport(project.id).then(
      (res) => {
        setRegenerating(false);
        if (res.report.error) {
          setReportError(res.report.error);
          return;
        }
        setReportRefresh((value) => value + 1);
      },
      (err) => {
        setRegenerating(false);
        setReportError(err instanceof Error ? err.message : String(err));
      },
    );
  };

  const tabs = project ? (
    <div className="seg" role="group" aria-label={t("projectViewSwitch")}>
      <button
        type="button"
        className={`seg-btn${tab === "journal" ? " is-on" : ""}`}
        aria-pressed={tab === "journal"}
        onClick={() => setTab("journal")}
      >
        {t("projectJournalTab")}
      </button>
      <button
        type="button"
        className={`seg-btn${tab === "sessions" ? " is-on" : ""}`}
        aria-pressed={tab === "sessions"}
        onClick={() => setTab("sessions")}
      >
        {t("projectSessionsTab")}
      </button>
      <button
        type="button"
        className={`seg-btn${tab === "inspect" ? " is-on" : ""}`}
        aria-pressed={tab === "inspect"}
        onClick={() => setTab("inspect")}
      >
        {t("projectInspectTab")}
      </button>
    </div>
  ) : null;

  const table = (
    <ProjectTable
      group={group}
      headExtra={tabs}
      streamBySession={props.streamBySession}
      retryingSessions={props.retryingSessions}
      onSelectSession={props.onSelectSession}
      onNewSession={props.onNewSession}
      onRetrySession={props.onRetrySession}
      onCloseSession={props.onCloseSession}
      onArchiveSession={props.onArchiveSession}
      onReopenSession={props.onReopenSession}
      onDeleteProject={props.onDeleteProject}
    />
  );

  if (!project || tab === "sessions") return table;

  return (
    <div className="panel">
      <header className="panel-head">
        <div>
          <div className="isub">
            <span title={group.path ?? ""}>{group.path || t("noDirectoryPath")}</span>
            {group.gitBranch && (
              <>
                {" - "}
                <span>
                  {t("branchLabel")}
                  {labelColon(lang)}
                  {group.gitBranch}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="head-actions">
          {tabs}
          {/* Secondary: the header of the centre, right above, already carries the primary one */}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => props.onNewSession(project.id, group.path ?? undefined)}
          >
            {t("newSessionInProject")}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => {
              void props.onDeleteProject(project.id);
            }}
          >
            {t("deleteProject")}
          </button>
        </div>
      </header>

      {tab === "inspect" ? (
        inspection ? (
          <ProjectInspect
            inspection={inspection}
            regenerating={regenerating}
            reportError={reportError}
            onRegenerate={regenerate}
            onSelectSession={props.onSelectSession}
          />
        ) : inspectError ? (
          <div className="strips-empty">
            <strong>{t("inspectUnavailable")}</strong>
            <span>{inspectError}</span>
          </div>
        ) : null
      ) : journal ? (
        <ProjectJournal
          journal={journal}
          onSelectSession={props.onSelectSession}
          onShowAllSessions={() => setTab("sessions")}
        />
      ) : error ? (
        <div className="strips-empty">
          <strong>{t("journalUnavailable")}</strong>
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
};
