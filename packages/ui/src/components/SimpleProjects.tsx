import React, { useState } from "react";
import {
  isSessionVisibleInSlime,
  type AgentAvailability,
  type AgentModelMap,
  type ProjectJournal,
  type ProjectRecord,
} from "@thinnytt/shared";
import type { UiSession } from "../api";
import type { UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { PathText, tildePath } from "./PathText";
import { tabForProject, type ProjectTab } from "../projectTabs";
import { IconChevronLeft, IconFolder, IconPlus } from "./Icons";
import { AddProjectSheet, addedProjectsNote, type AddProjectsResult } from "./AddProjectSheet";
import type { SettingsTab } from "./SettingsPanel";
import { ProjectTabBar } from "./report/ProjectTabBar";
import { ProjectTabBody } from "./report/ProjectTabBody";
import { ProjectServersBar } from "./ProjectServersBar";
import type { ProjectServersHandle } from "../useProjectServers";

export interface SimpleProjectsProps {
  lang: UiLang;
  projects: readonly ProjectRecord[];
  /** The sessions the daemon keeps open: they say which projects are at work. */
  sessions: readonly UiSession[];
  /** The project whose journal is open. Null shows the list of the projects. */
  openProjectId: string | null;
  /** Moves each time something of a project may have changed. */
  refreshKey: number;
  journal: ProjectJournal | null;
  /** Why the journal of the open project could not be read. */
  error: string | null;
  /** The local servers of the open project, as `useProjectServers` reads them. Absent: nothing is said of them. */
  servers?: ProjectServersHandle;
  onOpenProject: (projectId: string) => void;
  onBack: () => void;
  onSelectSession: (sessionId: string) => void;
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
  /** The sessions whose last order runs again. */
  retryingSessions?: Readonly<Record<string, boolean>>;
  /** Runs the last order of a session in error again. */
  onResumeSession?: (sessionId: string) => Promise<void>;
  /** Deletes a session of ThinnyTT. The agent that ran it is not touched. */
  onDeleteSession?: (sessionId: string) => Promise<void>;
  /** Closes a session: a card at rest of the board of the tab Actions leaves it. */
  onCloseSession?: (sessionId: string) => Promise<void>;
  /**
   * Adds folders as projects, for the sheet Ajouter un projet: one folder, or the projects a
   * folder holds. Absent, the view offers no way to add: the sheet needs the shell to keep them.
   */
  onAddProjects?: (paths: string[]) => Promise<AddProjectsResult>;
}

/** What the Simple says of the projects: their list, then the tabs of the one that is open. */
export const SimpleProjects: React.FC<SimpleProjectsProps> = ({
  lang,
  projects,
  sessions,
  openProjectId,
  refreshKey,
  journal,
  error,
  servers,
  onOpenProject,
  onBack,
  onSelectSession,
  onProject,
  agents,
  agentModels,
  onOpenSettings,
  showSubagents,
  onShowSubagentsChange,
  retryingSessions,
  onResumeSession,
  onDeleteSession,
  onCloseSession,
  onAddProjects,
}) => {
  const openProject = openProjectId ? (projects.find((project) => project.id === openProjectId) ?? null) : null;
  const [last, setLast] = useState<{ id: string; tab: ProjectTab }>({ id: "", tab: "journal" });
  const tab = tabForProject(last, openProject?.id ?? "");
  // Sets the tab shown, the way the Expert does: a line of the journal opens another tab.
  const setTab = (next: ProjectTab) => setLast({ id: openProject?.id ?? "", tab: next });
  // The sheet that adds projects, and what the view keeps saying once it closed.
  const [addOpen, setAddOpen] = useState(false);
  const [addNote, setAddNote] = useState("");

  /** The sheet added its projects: it closes, and the view says what was kept and what was refused. */
  const handleAdded = (result: AddProjectsResult) => {
    setAddOpen(false);
    setAddNote(addedProjectsNote(lang, result));
  };

  if (openProject) {
    return (
      <div className="nod-project">
        <button type="button" className="btn btn-sm nod-project-back" onClick={onBack}>
          <IconChevronLeft size={12} />
          <span>{ntr(lang, "navProjects")}</span>
        </button>
        <header className="nod-section-header">
          <h1>{openProject.name}</h1>
          <p className="nod-project-path is-code" title={openProject.path}>
            <PathText value={tildePath(openProject.path)} />
          </p>
        </header>
        {/* What listens from the folder, and what ThinnyTT launches there: a strip under the title */}
        {servers && <ProjectServersBar read={servers} onLaunch={servers.launch} onStop={servers.stop} />}
        <ProjectTabBar tab={tab} onChange={setTab} showSessions={false} />
        <ProjectTabBody
          tab={tab}
          project={openProject}
          refreshKey={refreshKey}
          journal={journal}
          journalError={error}
          onSelectSession={onSelectSession}
          onOpenTab={setTab}
          onProject={onProject}
          agents={agents}
          agentModels={agentModels}
          onOpenSettings={onOpenSettings}
          sessions={sessions.filter((session) => session.projectId === openProject.id)}
          showSubagents={showSubagents}
          onShowSubagentsChange={onShowSubagentsChange}
          retryingSessions={retryingSessions}
          onResumeSession={onResumeSession}
          onDeleteSession={onDeleteSession}
          onCloseSession={onCloseSession}
        />
      </div>
    );
  }

  return (
    <div className="nod-project">
      <header className="nod-section-header">
        <h1>{ntr(lang, "navProjects")}</h1>
      </header>
      {/* The bar of the view, under the band: what the view is for and what its last command said
          at the left, its action at the right */}
      <div className="nod-view-bar">
        <div className="nod-view-lead">
          <p>{ntr(lang, "projectsSubtitle")}</p>
          <p className="nod-view-note" role="status">
            {addNote}
          </p>
        </div>
        {onAddProjects && (
          <button type="button" className="btn nod-view-action" onClick={() => setAddOpen(true)}>
            <IconPlus size={14} />
            <span>{ntr(lang, "projectsAdd")}</span>
          </button>
        )}
      </div>
      {projects.length === 0 ? (
        <p className="field-hint">{ntr(lang, "projectsEmpty")}</p>
      ) : (
        <ul className="nod-card-list">
          {projects.map((project) => {
            const open = sessions.filter(
              (session) => session.projectId === project.id && isSessionVisibleInSlime(session),
            );
            const running = open.filter((session) => session.status === "running").length;
            const waiting = open.filter((session) => session.status === "waiting_approval").length;
            return (
              <li key={project.id} className="nod-item-card">
                <div className="nod-item-main">
                  <div className="nod-item-head">
                    <IconFolder size={14} />
                    <b>{project.name}</b>
                  </div>
                  <p className="nod-item-text nod-project-path is-code" title={project.path}>
                    <PathText value={tildePath(project.path)} />
                  </p>
                  <div className="nod-item-meta">
                    {running === 0 && waiting === 0 ? (
                      <span>{ntr(lang, "projectsQuiet")}</span>
                    ) : (
                      <>
                        {running > 0 && <span>{ntr(lang, "projectsRunning", { n: running })}</span>}
                        {running > 0 && waiting > 0 && <span aria-hidden="true">·</span>}
                        {waiting > 0 && <span>{ntr(lang, "projectsWaiting", { n: waiting })}</span>}
                      </>
                    )}
                  </div>
                </div>
                <div className="nod-item-actions">
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => onOpenProject(project.id)}
                  >
                    {ntr(lang, "projectsOpen")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {addOpen && onAddProjects && (
        <AddProjectSheet
          lang={lang}
          projects={projects}
          onClose={() => setAddOpen(false)}
          onAdd={onAddProjects}
          onAdded={handleAdded}
        />
      )}
    </div>
  );
};
