import React from "react";
import { isReadOnlyAgent, type SessionStatus } from "@thinnytt/shared";
import type { UiSession } from "../api";
import { AGENT_LABELS, getSessionPreviewText, statusLabel } from "../projectUtils";
import { useT, type UiLang } from "../i18n";
import { elapsedText, stateStartMs } from "../simpleBoard";
import { formatDuration } from "./chat/transcript";
import { formatCost as formatUsageCost } from "./chat/ContextView";

export function statusToken(status: SessionStatus): string {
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

/** The cost with its unit, exactly as the Context tab writes it ("$0,29"); nothing when the session reported no cost. */
export function formatCost(costUsd: number | null | undefined, lang: UiLang): string {
  if (typeof costUsd !== "number" || !Number.isFinite(costUsd)) return "";
  return formatUsageCost(costUsd, lang) ?? "";
}

export interface SessionFicheProps {
  session: UiSession;
  /** The clock of the board: every figure of the deck changes together. */
  now: number;
  streamText: string;
  lang: UiLang;
  retrying?: boolean;
  /** Messages loaded for the session; left out when the daemon has not sent them. */
  messageCount?: number;
  /** The tool a pending approval waits for, when there is one. */
  approvalTool?: string | null;
  onSelectSession: (sessionId: string) => void;
  onRetrySession: (sessionId: string) => void | Promise<void>;
  onCloseSession: (sessionId: string) => void | Promise<void>;
  onArchiveSession: (sessionId: string) => void | Promise<void>;
}

/** One session of the Advanced dashboard: what it is, in what state, since when, at what cost, and what can be done with it. */
export const SessionFiche: React.FC<SessionFicheProps> = ({
  session,
  now,
  streamText,
  lang,
  retrying = false,
  messageCount,
  approvalTool = null,
  onSelectSession,
  onRetrySession,
  onCloseSession,
  onArchiveSession,
}) => {
  const t = useT();
  const token = statusToken(session.status);
  const title = session.title?.trim() || t("untitledSession");
  const projectName = session.projectName?.trim() || t("noProject");
  const agentName = AGENT_LABELS[session.agentType];
  const stateText = statusLabel(lang, session.status);
  const preview = getSessionPreviewText(session, streamText, lang).text;
  // A session that waits says what for; the summary of the daemon would only repeat its state.
  const summary =
    session.status === "waiting_approval" && approvalTool
      ? t("bandWaitsFor", { tool: approvalTool })
      : preview;
  const cost = formatCost(session.costUsd, lang);
  const turn =
    typeof session.lastTurnMs === "number" ? formatDuration(session.lastTurnMs, lang, t) : "";
  const elapsed = elapsedText(session, now, lang, t);
  const hasMessages = typeof messageCount === "number";
  const figureParts = [
    cost,
    hasMessages
      ? t(messageCount === 1 ? "ficheMessageOne" : "ficheMessages", { n: messageCount })
      : "",
  ].filter(Boolean);
  const hasFigures = figureParts.length > 0;
  const started = stateStartMs(session) > 0;

  return (
    <article className="fiche" data-session-id={session.id}>
      <div className="fiche-main">
        <button
          type="button"
          className="fiche-hit"
          onClick={() => onSelectSession(session.id)}
          title={title}
        >
          <span className="fiche-line">
            <span className="fiche-dot">
              <i className={`dot dot-${token}`} aria-hidden="true" />
            </span>
            <span className="fiche-title">{title}</span>
            <span className={`fiche-state t-${token}`}>{stateText}</span>
          </span>
          {summary && (
            <span className="fiche-summary" title={summary}>
              {summary}
            </span>
          )}
        </button>
        <div className="fiche-foot">
          <span className="fiche-meta">{`${projectName} · ${agentName}`}</span>
          <span className="fiche-actions">
            {session.status === "error" && !isReadOnlyAgent(session.agentType) && (
              <button
                type="button"
                className="mini-btn"
                disabled={retrying}
                onClick={() => void onRetrySession(session.id)}
                title={t("retry")}
              >
                {retrying ? t("retrying") : t("retry")}
              </button>
            )}
            <button
              type="button"
              className="mini-btn"
              onClick={() => void onCloseSession(session.id)}
              title={t("close")}
            >
              {t("close")}
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => void onArchiveSession(session.id)}
              title={t("archive")}
            >
              {t("archive")}
            </button>
          </span>
        </div>
      </div>

      <div className="fiche-side">
        <b
          className="fiche-elapsed"
          title={started ? t("elapsedSince", { t: elapsed }) : undefined}
        >
          {elapsed}
        </b>
        {turn && (
          <span className="fiche-fig" title={t("lastTurnDuration", { d: turn })}>
            {t("ficheTurn", { d: turn })}
          </span>
        )}
        {hasFigures && (
          <span className="fiche-fig" title={cost ? t("sessionCost", { c: cost }) : undefined}>
            {figureParts.join(" · ")}
          </span>
        )}
      </div>
    </article>
  );
};
