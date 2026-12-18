import React, { useCallback, useState } from "react";
import type { ProjectAction, ProjectRecord, WorkStage } from "@thinnytt/shared";
import { api } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { useProjectRead } from "../../useProjectRead";
import { ActionsBoard, ActionEditor, type DropTarget } from "./ActionsBoard";

/** The tab Actions: a line to create, the board or the list, and the editor of one action. */
export const ActionsTab: React.FC<{ project: ProjectRecord; refreshKey: number; onSelectSession: (sessionId: string) => void }> = ({
  project,
  refreshKey,
  onSelectSession,
}) => {
  const t = useT();
  const lang = useLang();
  const read = useCallback((id: string) => api.getProjectActions(id), []);
  const { data, error, again } = useProjectRead(project.id, refreshKey, read);
  const [list, setList] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProjectAction | null>(null);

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

  const drop = (actionId: string, target: DropTarget) =>
    void write(async () => {
      await api.moveAction(actionId, target.status, target.position);
      again();
    });

  return (
    <div className="kban">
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
        <button type="submit" className="btn btn-sm btn-go" disabled={busy || !title.trim()}>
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
          list={list}
          busyId={busy ? "all" : null}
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
        />
      ) : null}
    </div>
  );
};
