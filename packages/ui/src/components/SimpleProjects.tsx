import React, { useEffect, useState } from "react";
import {
  isSessionVisibleInSlime,
  type AgentAvailability,
  type AgentModelMap,
  type ProjectFoundAddress,
  type ProjectJournal,
  type ProjectRecord,
  type ScheduleRecord,
} from "@thinnytt/shared";
import type { UiSession } from "../api";
import { serverCauseLine } from "../failureLine";
import { tr, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { PathText, tildePath } from "./PathText";
import { idleLine, projectActivityMs, projectsByActivity } from "../projectUtils";
import { foundNotKept, projectReports } from "../projectDestinations";
import type { ProjectListeningsRead } from "../useProjectListenings";
import { tabForProject, type ProjectTab } from "../projectTabs";
import { IconChevronLeft, IconFolder, IconPlus } from "./Icons";
import { AddProjectSheet, addedProjectsNote, type AddProjectsResult } from "./AddProjectSheet";
import type { SettingsTab } from "./SettingsPanel";
import { ProjectTabBar } from "./report/ProjectTabBar";
import { ProjectTabBody } from "./report/ProjectTabBody";
import { ProjectAddresses } from "./ProjectAddresses";
import { ProjectDestinations } from "./ProjectDestinations";
import { ProjectServersBar } from "./ProjectServersBar";
import type { ProjectServersHandle } from "../useProjectServers";

/** The inactivity of a project is read against a clock that moves twice a minute. */
const CLOCK_TICK_MS = 30_000;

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
  /** What listens from the folder of every project, as `useProjectListenings` reads it. Absent: no local server is said on the list. */
  listenings?: ProjectListeningsRead;
  /** The addresses the folder of the open project declares. Absent: they are not said on its page. */
  found?: readonly ProjectFoundAddress[];
  /** The tasks of the shell, with the session of their last run: the reports the cards open. */
  schedules?: readonly ScheduleRecord[];
  onOpenProject: (projectId: string) => void;
  onBack: () => void;
  onSelectSession: (sessionId: string) => void;
  /** Opens the page of a task on the report tab of the session of its last run. Absent: no report is said on the cards. */
  onOpenSchedulePage?: (scheduleId: string) => void;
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
  /** Deletes a project of ThinnyTT, once its owner confirmed. Its folder stays on the Mac. Absent: no action deletes. */
  onDeleteProject?: (projectId: string) => Promise<void>;
  /** Shows the folder of a project in the Finder. A refusal is thrown back to the list, which says it. */
  onRevealProject?: (projectId: string) => Promise<void>;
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
  listenings,
  found,
  schedules,
  onOpenProject,
  onBack,
  onSelectSession,
  onOpenSchedulePage,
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
  onDeleteProject,
  onRevealProject,
}) => {
  const openProject = openProjectId ? (projects.find((project) => project.id === openProjectId) ?? null) : null;
  const [last, setLast] = useState<{ id: string; tab: ProjectTab }>({ id: "", tab: "journal" });
  const tab = tabForProject(last, openProject?.id ?? "");
  // Sets the tab shown, the way the Expert does: a line of the journal opens another tab.
  const setTab = (next: ProjectTab) => setLast({ id: openProject?.id ?? "", tab: next });
  // The sheet that adds projects, and what the view keeps saying once it closed.
  const [addOpen, setAddOpen] = useState(false);
  const [addNote, setAddNote] = useState("");
  // The clock the inactivity of each project is read against.
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  // The project whose deletion is asked: a first click asks, the second deletes.
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // The project an action is being run for: its buttons wait.
  const [busy, setBusy] = useState<string | null>(null);

  /** The sheet added its projects: it closes, and the view says what was kept and what was refused. */
  const handleAdded = (result: AddProjectsResult) => {
    setAddOpen(false);
    setAddNote(addedProjectsNote(lang, result));
  };

  const handleReveal = async (project: ProjectRecord) => {
    if (!onRevealProject) return;
    setBusy(project.id);
    try {
      await onRevealProject(project.id);
    } catch (err) {
      const status = (err as { status?: number }).status;
      const reason = err instanceof Error ? err.message : String(err);
      // The folder left the Mac: the Finder would have opened on the last folder it showed, so nothing was shown.
      setAddNote(
        status === 410
          ? ntr(lang, "projectsFolderGone", { name: project.name, path: tildePath(project.path) })
          : ntr(lang, "projectsRevealFailed", { reason }),
      );
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (project: ProjectRecord) => {
    if (!onDeleteProject) return;
    setBusy(project.id);
    try {
      await onDeleteProject(project.id);
      setAddNote(ntr(lang, "projectsDeleted", { name: project.name }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setAddNote(ntr(lang, "projectsDeleteFailed", { name: project.name, reason }));
    } finally {
      setConfirmDelete(null);
      setBusy(null);
    }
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
        {/* The addresses the folder does not tell: the production, a staging. Each opens in the browser. Then the ones it declares, read alone */}
        <ProjectAddresses lang={lang} project={openProject} found={found} onProject={onProject} />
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
          {/* What was known stays on the cards when the ports cannot be read; the failure says why */}
          {listenings?.error && (
            <p className="nod-view-note" role="status">
              {(() => {
                const why = serverCauseLine(listenings.error, lang);
                return (
                  <>
                    {tr(lang, "serversUnreadable")} {why.words}
                    {why.tool && ` ${why.tool}`}
                  </>
                );
              })()}
            </p>
          )}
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
          {/* The most recent first: what happened in a project last, a session or a change of its record */}
          {projectsByActivity(projects).map((project) => {
            const open = sessions.filter(
              (session) => session.projectId === project.id && isSessionVisibleInSlime(session),
            );
            const running = open.filter((session) => session.status === "running").length;
            const waiting = open.filter((session) => session.status === "waiting_approval").length;
            const activityMs = projectActivityMs(project);
            const confirming = confirmDelete === project.id;
            const atWork = busy === project.id;
            const lastActivity = new Date(activityMs).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB");
            return (
              <li key={project.id} className="nod-item-card" data-project-id={project.id}>
                <div className="nod-item-main">
                  <div className="nod-item-head">
                    <IconFolder size={14} />
                    <b>{project.name}</b>
                  </div>
                  <p className="nod-item-text nod-project-path is-code" title={project.path}>
                    <PathText value={tildePath(project.path)} />
                  </p>
                  {/* What a click opens for the project: its addresses (kept, then found in its folder), its servers that listen, the report of its tasks */}
                  <ProjectDestinations
                    lang={lang}
                    project={project}
                    found={foundNotKept(project, listenings?.found?.[project.id] ?? [])}
                    servers={listenings?.servers?.[project.id] ?? []}
                    reports={onOpenSchedulePage ? projectReports(project.id, schedules ?? []) : []}
                    onOpenReport={onOpenSchedulePage ?? (() => undefined)}
                  />
                  <div className="nod-item-meta">
                    {running > 0 && <span>{ntr(lang, "projectsRunning", { n: running })}</span>}
                    {running > 0 && waiting > 0 && <span aria-hidden="true">·</span>}
                    {waiting > 0 && <span>{ntr(lang, "projectsWaiting", { n: waiting })}</span>}
                    {running === 0 && waiting === 0 && <span>{ntr(lang, "projectsQuiet")}</span>}
                    {running === 0 && <span aria-hidden="true">·</span>}
                    {/* The date of inactivity: since the last session that moved, or the last change
                        of the record. A project at work is not idle: it says what runs and waits. */}
                    {running === 0 && (
                      <span title={lastActivity}>
                        {idleLine(activityMs, lang, nowMs)}
                      </span>
                    )}
                  </div>
                  {/* Told as it comes, so the ask is heard as well as seen. */}
                  {confirming && (
                    <p className="nod-item-text" role="status">
                      {ntr(lang, "projectsDeleteNote")}
                    </p>
                  )}
                </div>
                <div className="nod-item-actions">
                  {confirming ? (
                    <>
                      <button
                        type="button"
                        className="mini-btn btn-danger"
                        disabled={atWork}
                        onClick={() => void handleDelete(project)}
                      >
                        {ntr(lang, "projectsConfirmDelete")}
                      </button>
                      <button type="button" className="mini-btn" disabled={atWork} onClick={() => setConfirmDelete(null)}>
                        {tr(lang, "cancel")}
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="mini-btn" onClick={() => onOpenProject(project.id)}>
                        {ntr(lang, "projectsOpen")}
                      </button>
                      {onRevealProject && (
                        <button
                          type="button"
                          className="mini-btn"
                          disabled={atWork}
                          title={ntr(lang, "projectsFinderOf", { name: project.name })}
                          onClick={() => void handleReveal(project)}
                        >
                          {ntr(lang, "projectsFinder")}
                        </button>
                      )}
                      {onDeleteProject && (
                        <button
                          type="button"
                          className="mini-btn is-destructive"
                          onClick={() => setConfirmDelete(project.id)}
                        >
                          {tr(lang, "actionDelete")}
                        </button>
                      )}
                    </>
                  )}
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
