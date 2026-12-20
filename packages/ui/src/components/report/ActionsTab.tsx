import React, { useCallback, useState } from "react";
import type { ProjectAction, ProjectRecord, WorkStage } from "@thinnytt/shared";
import { api, type UiSession } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { listedSessions, sessionState } from "../../sessionsSection";
import { useProjectRead } from "../../useProjectRead";
import { ActionsBoard, ActionEditor, type DropTarget } from "./ActionsBoard";
import { SectionTabs } from "./SectionTabs";
import { SessionsSection } from "./SessionsSection";

type Section = "actions" | "sessions";

export interface ActionsTabProps {
  project: ProjectRecord;
  refreshKey: number;
  /** The sessions of the project, as the shell holds them. Absent: the section Sessions lists none. */
  sessions?: readonly UiSession[];
  /** The setting that shows the subagents in the lists. Absent: the switch stands unchecked and quiet. */
  showSubagents?: boolean;
  /** Changes that setting; the shell saves it and reads the state again. */
  onShowSubagentsChange?: (value: boolean) => void;
  /** The sessions whose last order runs again. */
  retryingSessions?: Readonly<Record<string, boolean>>;
  onSelectSession: (sessionId: string) => void;
  /** Runs the last order of a session in error again. */
  onResumeSession?: (sessionId: string) => Promise<void>;
  /** Deletes a session of ThinnyTT. The agent that ran it is not touched. */
  onDeleteSession?: (sessionId: string) => Promise<void>;
  /** Closes a session at rest of the board. */
  onCloseSession?: (sessionId: string) => Promise<void>;
}

/**
 * The tab Actions: its board of actions with the sessions of the project, or those sessions by state,
 * under a row of two sections; then the editor of one action.
 */
export const ActionsTab: React.FC<ActionsTabProps> = ({ project, refreshKey, sessions = [], showSubagents = false, onShowSubagentsChange = () => undefined, retryingSessions = {}, onSelectSession, onResumeSession, onDeleteSession, onCloseSession }) => {
  const t = useT();
  const lang = useLang();
  const read = useCallback((id: string) => api.getProjectActions(id), []);
  const { data, error, again } = useProjectRead(project.id, refreshKey, read);
  const [section, setSection] = useState<Section>("actions");
  const [list, setList] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [sessionFailure, setSessionFailure] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProjectAction | null>(null);
  // What waits for the owner is said on the section itself: the board stays the section shown first.
  const toResume = listedSessions(sessions).filter((session) => sessionState(session) === "error").length;

  const write = async (run: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setFailure(null);
    try {
      await run();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  const remove = async (sessionId: string) => {
    if (!onDeleteSession) return;
    setBusy(true);
    setSessionFailure(null);
    try {
      await onDeleteSession(sessionId);
      // An action that carried the session lost its link.
      again();
    } catch (err) {
      // The daemon refuses a session at work in its own words: the page says it in its own.
      const refused = (err as { code?: string } | null)?.code === "session_running";
      const reason = refused ? t("sessionDeleteRefused") : err instanceof Error ? err.message : String(err);
      setSessionFailure(`${t("sessionDeleteFailed")}${labelColon(lang)}${reason}`);
    }
    setBusy(false);
  };

  const close = async (sessionId: string) => {
    if (!onCloseSession) return;
    setBusy(true);
    setSessionFailure(null);
    try {
      await onCloseSession(sessionId);
    } catch (err) {
      setSessionFailure(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  const drop = (actionId: string, target: DropTarget) =>
    void write(async () => {
      await api.moveAction(actionId, target.status, target.position);
      again();
    });

  return (
    <div className="kban">
      <SectionTabs<Section>
        label={t("actionsSectionsLabel")}
        value={section}
        onChange={setSection}
        sections={[
          { id: "actions", label: t("projectActionsTab") },
          {
            id: "sessions",
            label: t("projectSessionsTab"),
            count: toResume,
            alert: true,
            ariaLabel: toResume === 1 ? t("sessionsToResumeOne") : toResume > 1 ? t("sessionsToResumeMany", { n: toResume }) : t("projectSessionsTab"),
          },
        ]}
      />
      {section === "sessions" ? (
        <SessionsSection
          sessions={sessions}
          showSubagents={showSubagents}
          onShowSubagentsChange={onShowSubagentsChange}
          retryingSessions={retryingSessions}
          busy={busy}
          failure={sessionFailure}
          onOpen={onSelectSession}
          onResume={(sessionId) => void onResumeSession?.(sessionId)}
          onDelete={(sessionId) => void remove(sessionId)}
        />
      ) : (
        <>
          <form
            className="kban-add"
            onSubmit={(event) => {
              event.preventDefault();
              const name = title.trim();
              if (busy || !name) return;
              void write(async () => {
                await api.createProjectAction(project.id, { title: name });
                setTitle("");
                again();
              });
            }}
          >
            <input className="report-search" value={title} placeholder={t("actionsAddPlaceholder")} aria-label={t("actionTitleLabel")} onChange={(event) => setTitle(event.target.value)} />
            <button type="submit" className="btn btn-go" disabled={busy || !title.trim()}>
              {t("actionsAdd")}
            </button>
            <div className="seg" role="group" aria-label={t("actionsViewLabel")}>
              <button type="button" className={`seg-btn${!list ? " is-on" : ""}`} aria-pressed={!list} onClick={() => setList(false)}>
                {t("actionsBoardView")}
              </button>
              <button type="button" className={`seg-btn${list ? " is-on" : ""}`} aria-pressed={list} onClick={() => setList(true)}>
                {t("actionsListView")}
              </button>
            </div>
          </form>
          {failure ? <p className="journal-empty t-error">{t("actionsWriteFailed")}{labelColon(lang)}{failure}</p> : null}
          {error ? (
            <div className="strips-empty">
              <strong>{t("actionsUnavailable")}</strong>
              <span>{error}</span>
            </div>
          ) : null}
          {editing ? (
            <section className="journal-section" aria-labelledby="kedit">
              <h2 id="kedit" className="journal-head">{t("actionEdit")}</h2>
              <ActionEditor
                action={editing}
                busy={busy}
                onCancel={() => setEditing(null)}
                onSave={(patch: { title: string; details: string; stage: WorkStage | null; branch: string | null }) =>
                  void write(async () => {
                    await api.updateAction(editing.id, patch);
                    setEditing(null);
                    again();
                  })
                }
              />
            </section>
          ) : null}
          {data ? (
            <ActionsBoard
              view={data}
              sessions={sessions}
              list={list}
              busyId={busy ? "all" : null}
              retryingSessions={retryingSessions}
              onDrop={drop}
              onLaunch={(action) =>
                void write(async () => {
                  const launched = await api.launchAction(action.id);
                  again();
                  onSelectSession(launched.session.id);
                })
              }
              onOpen={onSelectSession}
              onEdit={setEditing}
              onDelete={(action) =>
                void write(async () => {
                  await api.deleteAction(action.id);
                  again();
                })
              }
              onResumeSession={(sessionId) => void onResumeSession?.(sessionId)}
              onCloseSession={(sessionId) => void close(sessionId)}
              onDeleteSession={(sessionId) => void remove(sessionId)}
              onShowSessions={() => setSection("sessions")}
            />
          ) : null}
          {/* Why the last act on a session of the board failed, said where it was asked. */}
          {sessionFailure ? <p className="journal-empty t-error">{sessionFailure}</p> : null}
        </>
      )}
    </div>
  );
};
