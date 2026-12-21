import React from "react";
import type { SessionStatus, SubagentSummary } from "@thinnytt/shared";
import { STATUS_LABELS, useLang, useT } from "../../i18n";
import { IconChevron } from "../Icons";
import { formatClock, formatDuration } from "../chat/transcript";

export interface SubagentsStripProps {
  /** The subagents of the session, as the daemon answers them: the oldest first. */
  subagents: readonly SubagentSummary[];
  /** Opens the page of the subagent a row names. */
  onOpen: (sessionId: string) => void;
}

/** The mark of each state, as the journal draws it: the colour rules alone draw no shape. */
const DOT: Record<SessionStatus, string> = {
  running: "dot-running",
  waiting_approval: "dot-waiting",
  error: "dot-error",
  completed: "dot-completed",
  idle: "dot-idle",
  archived: "dot-archived",
};

/** The token the page paints a state word with, as the top bar of the session does. */
function statusToken(status: SessionStatus): string {
  switch (status) {
    case "running":
      return "running";
    case "waiting_approval":
      return "waiting";
    case "completed":
      return "completed";
    case "error":
      return "error";
    case "archived":
      return "archived";
    default:
      return "idle";
  }
}

/**
 * The subagents of a session, folded under one line that counts them. Open, the list reads from
 * the oldest to the newest in the order the daemon answers, and scrolls past a screenful: one
 * session on the machine of the owner holds five hundred of them.
 */
export const SubagentsStrip: React.FC<SubagentsStripProps> = ({ subagents, onOpen }) => {
  const t = useT();
  const lang = useLang();
  if (subagents.length === 0) return null;
  const running = subagents.filter((sub) => sub.status === "running").length;
  const failed = subagents.filter((sub) => sub.status === "error").length;
  return (
    <details className="subagents">
      <summary>
        {`${t("subagentsStrip")} · ${subagents.length}`}
        {(running > 0 || failed > 0) && (
          <span className="session-meta-facts">
            {running > 0 && ` · ${t("subagentsRunning", { count: running })}`}
            {failed > 0 && ` · ${t("subagentsFailed", { count: failed })}`}
          </span>
        )}
        <IconChevron size={12} className="disclosure-chevron" />
      </summary>
      <ul className="subagent-list">
        {subagents.map((sub) => {
          const token = statusToken(sub.status);
          const clock = formatClock(sub.createdAt);
          const duration =
            typeof sub.lastTurnMs === "number" && sub.lastTurnMs > 0 ? formatDuration(sub.lastTurnMs, lang, t) : "";
          return (
            <li key={sub.id} className="subagent-row">
              <span className={`dot ${DOT[sub.status]}`} aria-hidden="true" />
              <button type="button" className="subagent-title" onClick={() => onOpen(sub.id)}>
                {sub.title.trim() || t("subagentUntitled")}
              </button>
              {sub.subagentType && (
                <code className="is-code" title={t("subagentType")}>
                  {sub.subagentType}
                </code>
              )}
              <span className="subagent-time">
                {clock}
                {clock && duration ? ` · ${duration}` : duration}
              </span>
              <span className={`t-${token}`}>{t(STATUS_LABELS[sub.status])}</span>
            </li>
          );
        })}
      </ul>
    </details>
  );
};
