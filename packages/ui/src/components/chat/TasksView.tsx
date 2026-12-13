import React from "react";
import type { SessionMessage, ToolStatus } from "@thinnytt/shared";
import { IconAlert, IconCheck, IconProgress } from "../Icons";
import { useT, type TKey } from "../../i18n";
import { ChatMarkdown } from "./ChatMarkdown";
import { buildTaskBoard, countCompleted, type TaskAgentCall, type TaskStatus } from "./tasks";
import { formatClock } from "./transcript";

interface TasksViewProps {
  messages: SessionMessage[];
  /** True while the session runs: a call without outcome is then still waiting. */
  running: boolean;
}

const STATUS_CLASS: Record<TaskStatus, string> = {
  pending: "is-pending",
  in_progress: "is-active",
  completed: "is-done",
};

const STATUS_KEYS: Record<TaskStatus, TKey> = {
  pending: "taskPending",
  in_progress: "taskInProgress",
  completed: "completed",
};

function planStateLabel(status: ToolStatus | null, running: boolean, t: ReturnType<typeof useT>): string {
  if (status === "success") return t("planAccepted");
  if (status === "failed") return t("planRefused");
  return running ? t("planWaiting") : "";
}

/** What the agent planned, asked and delegated in a session. */
export const TasksView: React.FC<TasksViewProps> = ({ messages, running }) => {
  const t = useT();
  const board = buildTaskBoard(messages);
  const empty =
    board.tasks.length === 0 && !board.plan && board.questions.length === 0 && board.agents.length === 0;

  if (empty) {
    return <p className="inspector-empty-note">{t("tasksEmpty")}</p>;
  }

  const done = countCompleted(board.tasks);
  const createdAtOf = (agent: TaskAgentCall) => messages.find((message) => message.id === agent.id)?.createdAt;

  return (
    <div className="taskboard">
      {board.tasks.length > 0 && (
        <section className="taskblock" aria-label={t("tasks")}>
          <div className="taskblock-head">
            <h3>{t("tasks")}</h3>
            <span className="taskblock-meta">{t("tasksProgress", { done, total: board.tasks.length })}</span>
          </div>
          <ul className="tasklist">
            {board.tasks.map((task) => (
              <li key={task.id} className={`task ${STATUS_CLASS[task.status]}`}>
                <span className="task-box" aria-hidden="true">
                  {task.status === "completed" ? (
                    <IconCheck size={12} />
                  ) : task.status === "in_progress" ? (
                    <i className="task-box-fill" />
                  ) : null}
                </span>
                <span className="task-text">
                  <span className="task-header">{task.content}</span>
                  {task.status === "in_progress" && task.activeForm && task.activeForm !== task.content ? (
                    <em className="task-active">{task.activeForm}</em>
                  ) : task.description && task.description !== task.content ? (
                    <em className="task-active">{task.description}</em>
                  ) : null}
                </span>
                <span className={`task-state ${task.status === "completed" ? "t-completed" : task.status === "in_progress" ? "t-running" : "t-idle"}`}>
                  {t(STATUS_KEYS[task.status])}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {board.plan && (
        <section className="taskblock" aria-label={t("planTitle")}>
          <div className="taskblock-head">
            <h3>{t("planTitle")}</h3>
            {planStateLabel(board.plan.status, running, t) && (
              <span className={`taskblock-meta ${board.plan.status === "failed" ? "t-error" : "t-idle"}`}>
                {planStateLabel(board.plan.status, running, t)}
              </span>
            )}
          </div>
          <ChatMarkdown text={board.plan.markdown} />
        </section>
      )}

      {board.questions.length > 0 && (
        <section className="taskblock" aria-label={t("questionsTitle")}>
          <div className="taskblock-head">
            <h3>{t("questionsTitle")}</h3>
          </div>
          <ul className="tasklist">
            {board.questions.map((question) => (
              <li key={question.id} className="task is-question">
                <span className="task-glyph" aria-hidden="true">
                  <IconAlert size={14} />
                </span>
                <div className="task-text">
                  {question.header && <span className="task-header">{question.header}</span>}
                  <p>{question.question}</p>
                  {question.options.length > 0 && (
                    <ul className="task-options">
                      {question.options.map((option, index) => (
                        <li key={`${question.id}-o${index}`}>
                          <span>{option.label}</span>
                          {option.description && <em>{option.description}</em>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <p className="task-hint">{t("questionAnswerHint")}</p>
        </section>
      )}

      {board.agents.length > 0 && (
        <section className="taskblock" aria-label={t("agentsTitle")}>
          <div className="taskblock-head">
            <h3>{t("agentsTitle")}</h3>
          </div>
          <ul className="tasklist">
            {board.agents.map((agent) => {
              const live = running && agent.status === "running";
              const createdAt = createdAtOf(agent);
              return (
                <li key={agent.id} className={`task is-agent${agent.status === "failed" ? " is-failed" : ""}`}>
                  <span className="task-glyph" aria-hidden="true">
                    {live ? <IconProgress size={14} /> : agent.status === "failed" ? <IconAlert size={14} /> : null}
                  </span>
                  <div className="task-text">
                    <span className="task-header">{agent.name ?? t("toolCatAgent")}</span>
                    <span className={agent.status === "failed" ? "t-error" : live ? "t-running" : "t-completed"}>
                      {agent.status === "failed"
                        ? t("toolStateFailed")
                        : live
                          ? t("running")
                          : t("toolStateSuccess")}
                    </span>
                    <p>{agent.description ?? t("agentNoDescription")}</p>
                    {createdAt && (
                      <time className="task-time" dateTime={createdAt}>
                        {formatClock(createdAt)}
                      </time>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
};
