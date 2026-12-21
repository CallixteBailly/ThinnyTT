import React, { useState } from "react";
import type { AgentAvailability, AgentModelMap, ProjectRecord } from "@thinnytt/shared";
import { labelColon, useLang, useT } from "../i18n";
import type { SettingsTab } from "./SettingsPanel";
import type { ProjectGroup } from "../projectUtils";
import { ProjectTable } from "./ProjectTable";
import { ProjectTabBar } from "./report/ProjectTabBar";
import { ProjectTabBody } from "./report/ProjectTabBody";
import { ProjectServersBar } from "./ProjectServersBar";
import { useProjectJournal } from "../useProjectJournal";
import { useProjectServers } from "../useProjectServers";
import { tabForProject, type ProjectTab } from "../projectTabs";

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
  /** Deletes a session of ThinnyTT. The agent that ran it is not touched. Absent: the section Sessions does not delete. */
  onDeleteSession?: (sessionId: string) => Promise<void>;
  /** Deletes the registered project (never offered for the no-project group). */
  onDeleteProject: (projectId: string) => void | Promise<void>;
  /** Replaces the project in the list of the shell, after a change of its scope. */
  onProject?: (project: ProjectRecord) => void;
  /** The tools of the Mac, drawn by the agents of the team. */
  agents?: readonly AgentAvailability[];
  /** The model of each agent, set in the settings. */
  agentModels?: AgentModelMap;
  /** Opens the settings of the shell on a tab. */
  onOpenSettings?: (tab: SettingsTab) => void;
  /** The setting that shows the subagents in the lists: the switch of the section Sessions carries it. */
  showSubagents?: boolean;
  /** Changes that setting; the shell saves it and reads the state again. */
  onShowSubagentsChange?: (value: boolean) => void;
}

/**
 * A project open in the console of the Expert. It opens on its journal: what is done, what runs
 * and what waits, each in one line. The other tabs sit beside it, the Rapport among them; the
 * table of its sessions is drawn around the body when it is shown. A group without a registered
 * project has no journal: it keeps its table of sessions alone.
 */
export const ProjectView: React.FC<ProjectViewProps> = (props) => {
  const { group, refreshKey } = props;
  const t = useT();
  const lang = useLang();
  const project = group.project;
  const [last, setLast] = useState<{ id: string; tab: ProjectTab }>({ id: "", tab: "journal" });
  const tab = tabForProject(last, project?.id ?? "");
  const chooseTab = (next: ProjectTab) => {
    if (project) setLast({ id: project.id, tab: next });
  };
  const { journal, error } = useProjectJournal(project?.id ?? null, refreshKey);
  // What listens from the folder of the project, read again while the page stays open (not on the
  // tab of its sessions, which draws no bar).
  const servers = useProjectServers(project?.id ?? "", tab !== "sessions");

  const tabs = project ? <ProjectTabBar tab={tab} onChange={chooseTab} /> : null;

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

        <div className="head-actions project-head-actions">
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

        {/* A row of its own under the title: it spans the whole width of the head */}
        <ProjectServersBar read={servers} onLaunch={servers.launch} onStop={servers.stop} />
      </header>

      <ProjectTabBody
        tab={tab}
        project={project}
        refreshKey={refreshKey}
        journal={journal}
        journalError={error}
        onSelectSession={props.onSelectSession}
        onShowAllSessions={() => chooseTab("sessions")}
        onOpenTab={chooseTab}
        onProject={props.onProject}
        agents={props.agents}
        agentModels={props.agentModels}
        onOpenSettings={props.onOpenSettings}
        sessions={group.allSessions}
        showSubagents={props.showSubagents}
        onShowSubagentsChange={props.onShowSubagentsChange}
        retryingSessions={props.retryingSessions}
        onResumeSession={props.onRetrySession}
        onDeleteSession={props.onDeleteSession}
        onCloseSession={props.onCloseSession}
      />
    </div>
  );
};
