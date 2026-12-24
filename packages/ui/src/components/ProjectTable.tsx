import React, { useEffect, useState } from "react";
import { isReadOnlyAgent, isSessionVisibleInSlime, type SessionStatus } from "@thinnytt/shared";
import {
  AGENT_LABELS,
  NO_PROJECT_KEY,
  formatRelativeTime,
  getSessionActivityIso,
  getSessionPreviewText,
  projectGroupDisplayName,
  type ProjectGroup,
} from "../projectUtils";
import { STATUS_LABELS, labelColon, useLang, useT } from "../i18n";

export interface ProjectTableProps {
  group: ProjectGroup;
  streamBySession: Record<string, string>;
  retryingSessions: Record<string, boolean>;
  onSelectSession: (sessionId: string) => void;
  onNewSession: (projectId?: string, initialCwd?: string) => void;
  onRetrySession: (sessionId: string) => Promise<void>;
  onCloseSession: (sessionId: string) => Promise<void>;
  onArchiveSession: (sessionId: string) => Promise<void>;
  onReopenSession: (sessionId: string) => Promise<void>;
  /** Deletes the registered project (never offered for the no-project group). */
  onDeleteProject?: (projectId: string) => void | Promise<void>;
  /** What the head of the panel shows before its buttons: the tabs of a project. With it the head stays, even without a session. */
  headExtra?: React.ReactNode;
}

function statusTextClass(
  status: SessionStatus,
  isArchived: boolean,
  isClosedOnly: boolean
): string {
  if (isArchived) return "t-archived";
  if (isClosedOnly) return "t-idle";
  switch (status) {
    case "running":
      return "t-running";
    case "waiting_approval":
      return "t-waiting";
    case "completed":
      return "t-completed";
    case "error":
      return "t-error";
    case "archived":
      return "t-archived";
    default:
      return "t-idle";
  }
}

export const ProjectTable: React.FC<ProjectTableProps> = ({
  group,
  streamBySession,
  retryingSessions,
  onSelectSession,
  onNewSession,
  onRetrySession,
  onCloseSession,
  onArchiveSession,
  onReopenSession,
  onDeleteProject,
  headExtra,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const t = useT();
  const lang = useLang();

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const openNewSession = () => {
    onNewSession(group.project?.id, group.path ?? undefined);
  };

  const groupName = projectGroupDisplayName(group, lang);

  // Without a session the panel shows its invitation alone, unless something sits in its head.
  const header = (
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
        {headExtra}
        {/* Secondary: the header of the centre, right above, already carries the primary one */}
        <button type="button" className="btn btn-sm" onClick={openNewSession}>
          {t("newSessionInProject")}
        </button>
        {onDeleteProject && group.project && (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => {
              void onDeleteProject(group.project!.id);
            }}
          >
            {t("deleteProject")}
          </button>
        )}
      </div>
    </header>
  );

  return (
    <div className="panel">
      {(group.allSessions.length > 0 || headExtra) && header}

      {group.allSessions.length === 0 ? (
        <div className="strips-empty">
          <strong>{t("noSessionsInProject")}</strong>
          <span>{t("startSessionToTrack", { name: groupName })}</span>
          <button type="button" className="btn btn-go" onClick={openNewSession}>
            {t("newSessionInProject")}
          </button>
        </div>
      ) : (
        <table className="table">
          {/* Agent, state, activity and actions keep the width of their content; the title
              column (title and summary line) takes the rest. Actions holds "Ouvrir", "Fermer"
              (or "Rouvrir") and "Archiver" on one line; a failure adds its retry and wraps. */}
          <colgroup>
            <col />
            <col style={{ width: "72px" }} />
            <col style={{ width: "88px" }} />
            <col style={{ width: "104px" }} />
            <col style={{ width: "208px" }} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{t("title")}</th>
              <th scope="col">{t("agent")}</th>
              <th scope="col">{t("status")}</th>
              <th scope="col">{t("activity")}</th>
              <th scope="col">{t("actions")}</th>
            </tr>
          </thead>
          <tbody>
            {group.allSessions.map((session) => {
              const isOpen = isSessionVisibleInSlime(session);
              const isArchived = session.status === "archived" || session.archivedAt !== null;
              const isClosedOnly = !isArchived && session.closedAt !== null;
              const preview = getSessionPreviewText(session, streamBySession[session.id], lang);
              const activityIso = getSessionActivityIso(session);
              const retrying = Boolean(retryingSessions[session.id]);
              const sessionTitle = session.title || t("untitledSession");

              const statusText = isArchived
                ? t("archived")
                : isClosedOnly
                ? t("closed")
                : t(STATUS_LABELS[session.status]);

              const statusClass = statusTextClass(session.status, isArchived, isClosedOnly);

              return (
                <tr key={session.id}>
                  <td>
                    <div className="clip" title={sessionTitle}>
                      {sessionTitle}
                    </div>
                    <div className="clip t-idle" style={{ fontSize: "var(--fs-small)" }} title={preview.text || t("noSummaryYet")}>
                      {preview.text || "-"}
                    </div>
                    {group.key === NO_PROJECT_KEY && session.cwd && (
                      <div
                        className="clip t-idle"
                        style={{ fontSize: "var(--fs-small)" }}
                        title={session.cwd}
                      >
                        {session.cwd}
                      </div>
                    )}
                  </td>
                  <td>{AGENT_LABELS[session.agentType]}</td>
                  <td>
                    <span className={statusClass}>{statusText}</span>
                  </td>
                  <td>
                    <span title={activityIso ? new Date(activityIso).toLocaleString() : ""}>
                      {formatRelativeTime(activityIso, lang, nowMs)}
                    </span>
                  </td>
                  <td>
                    <div className="table-actions">
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => onSelectSession(session.id)}
                      >
                        {t("open")}
                      </button>
                      {session.status === "error" && !isReadOnlyAgent(session.agentType) && (
                        <button
                          type="button"
                          className="mini-btn"
                          disabled={retrying}
                          onClick={() => {
                            void onRetrySession(session.id);
                          }}
                        >
                          {retrying ? t("retrying") : t("retry")}
                        </button>
                      )}
                      {isOpen ? (
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() => {
                            void onCloseSession(session.id);
                          }}
                        >
                          {t("close")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() => {
                            void onReopenSession(session.id);
                          }}
                        >
                          {t("reopen")}
                        </button>
                      )}
                      {!isArchived && (
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() => {
                            void onArchiveSession(session.id);
                          }}
                        >
                          {t("archive")}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
};
