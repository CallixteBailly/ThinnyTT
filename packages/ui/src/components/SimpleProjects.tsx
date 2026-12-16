import React from "react";
import { isSessionVisibleInSlime, type ProjectJournal, type ProjectRecord } from "@thinnytt/shared";
import type { UiSession } from "../api";
import type { UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { IconChevronLeft, IconFolder } from "./Icons";
import { ProjectJournal as JournalLists } from "./ProjectJournal";

export interface SimpleProjectsProps {
  lang: UiLang;
  projects: readonly ProjectRecord[];
  /** The sessions the daemon keeps open: they say which projects are at work. */
  sessions: readonly UiSession[];
  /** The project whose journal is open. Null shows the list of the projects. */
  openProjectId: string | null;
  journal: ProjectJournal | null;
  /** Why the journal of the open project could not be read. */
  error: string | null;
  onOpenProject: (projectId: string) => void;
  onBack: () => void;
  onSelectSession: (sessionId: string) => void;
}

/** What the Simple says of the projects: their list, then the journal of the one that is open. */
export const SimpleProjects: React.FC<SimpleProjectsProps> = ({
  lang,
  projects,
  sessions,
  openProjectId,
  journal,
  error,
  onOpenProject,
  onBack,
  onSelectSession,
}) => {
  const openProject = openProjectId ? (projects.find((project) => project.id === openProjectId) ?? null) : null;

  if (openProject) {
    return (
      <div className="nod-project">
        <button type="button" className="btn btn-sm nod-project-back" onClick={onBack}>
          <IconChevronLeft size={13} />
          <span>{ntr(lang, "navProjects")}</span>
        </button>
        <header className="nod-section-header">
          <h1>{openProject.name}</h1>
          <p className="nod-project-path">{openProject.path}</p>
        </header>
        {journal ? (
          <JournalLists journal={journal} onSelectSession={onSelectSession} />
        ) : error ? (
          <p className="field-hint t-error">{ntr(lang, "projectsUnreadable", { reason: error })}</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="nod-project">
      <header className="nod-section-header">
        <h1>{ntr(lang, "navProjects")}</h1>
        <p>{ntr(lang, "projectsSubtitle")}</p>
      </header>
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
                  <p className="nod-item-text nod-project-path">{project.path}</p>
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
    </div>
  );
};
