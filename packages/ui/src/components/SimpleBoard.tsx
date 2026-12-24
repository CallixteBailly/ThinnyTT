import React, { useEffect, useRef, useState } from "react";
import { isReadOnlyAgent, type ApprovalRequest } from "@thinnytt/shared";
import type { UiSession } from "../api";
import { useT, type Translate, type UiLang } from "../i18n";
import { AGENT_LABELS, formatRelativeTime, sessionSummaryLine } from "../projectUtils";
import { failureLine } from "../failureLine";
import { useBoardMotion, useDotPulse } from "../elementMotion";
import {
  elapsedText,
  foldedSessions,
  orderBands,
  type BandState,
} from "../simpleBoard";
import { IconChevron } from "./Icons";

/** The figures of the rows follow the clock while the list is shown. */
const CLOCK_TICK_MS = 30_000;

/** The rows take their height over the transition of the fold. */
const FOLD_MS = 160;

/** The groups of the list, in the order the reader is needed: what waits for him, what failed, what runs. */
const GROUPS: readonly BandState[] = ["waiting", "failed", "running"];

const HEADING: Record<BandState, Parameters<Translate>[0]> = {
  waiting: "listWaiting",
  failed: "listFailed",
  running: "listRunning",
};

const DOT: Record<BandState, string> = {
  waiting: "dot-waiting",
  failed: "dot-error",
  running: "dot-running",
};

export interface SimpleBoardProps {
  /** The open sessions, the ones the Advanced fiches would show. */
  sessions: UiSession[];
  approvals: ApprovalRequest[];
  lang: UiLang;
  retryingSessions: Record<string, boolean>;
  onSelectSession: (sessionId: string) => void;
  onRetrySession: (sessionId: string) => void | Promise<void>;
  onArchiveSession: (sessionId: string) => void | Promise<void>;
}

/** The start of an error as the daemon writes it, without its prefix. */
function errorReason(summary: string): string {
  return summary.replace(/^(?:Error|Erreur)\s*:\s*/i, "").trim();
}

function firstLine(text: string | null | undefined): string {
  return (text ?? "").split("\n").find((line) => line.trim().length > 0)?.trim() ?? "";
}

/** What the row says under its title: what it waits for, why it failed, or what it is doing. */
function sentenceOf(
  session: UiSession,
  state: BandState,
  approval: ApprovalRequest | undefined,
  t: Translate,
  lang: UiLang
): string {
  if (state === "waiting") {
    return approval ? t("bandWaitsFor", { tool: approval.toolName }) : t("bandWaits");
  }
  if (state === "failed") {
    // The cause the daemon read comes first; the words of the agent stand when it read none.
    const cause = failureLine(session, lang);
    if (cause) return t("bandFailedWith", { reason: cause });
    const reason = errorReason(sessionSummaryLine(session, lang));
    return reason ? t("bandFailedWith", { reason }) : t("bandFailed");
  }
  const step = firstLine(session.progressText);
  return step ? t("bandRunningWith", { step }) : t("running");
}

/** What a finished row says of a session in error. */
function foldSummary(session: UiSession, lang: UiLang): string {
  return failureLine(session, lang) ?? sessionSummaryLine(session, lang);
}

export const SimpleBoard: React.FC<SimpleBoardProps> = ({
  sessions,
  approvals,
  lang,
  retryingSessions,
  onSelectSession,
  onRetrySession,
  onArchiveSession,
}) => {
  const t = useT();
  const [folded, setFolded] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const foldRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const wasFolded = useRef(true);

  // The rows travel to their group, arrive and leave; a dot announces the change of state of its row.
  useBoardMotion(boardRef, sessions, folded);
  useDotPulse(boardRef);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // The unfolded rows fall under the bottom edge when the rows fill the centre:
  // on opening only, bring them back into view once they have taken their height.
  useEffect(() => {
    if (folded) {
      wasFolded.current = true;
      return;
    }
    if (!wasFolded.current) return;
    wasFolded.current = false;
    const timer = window.setTimeout(() => {
      foldRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }, FOLD_MS);
    return () => window.clearTimeout(timer);
  }, [folded]);

  const rows = orderBands(sessions);
  const others = foldedSessions(sessions);
  const doneCount = others.filter((session) => session.status === "completed").length;
  const idleCount = others.length - doneCount;
  const foldParts: string[] = [];
  if (doneCount > 0) foldParts.push(doneCount === 1 ? t("doneOne") : t("doneMany", { n: doneCount }));
  if (idleCount > 0) foldParts.push(idleCount === 1 ? t("idleOne") : t("idleMany", { n: idleCount }));
  const foldLabel = foldParts.join(" · ");

  if (sessions.length === 0) {
    return (
      <div className="strips-empty">
        <div className="slime-blob is-idle" aria-hidden="true" />
        <p>{t("noOpenSessions")}</p>
      </div>
    );
  }

  // The section around the list already carries the title of the centre as its label.
  return (
    <div className="board" ref={boardRef}>
      <div className="board-col">
        {GROUPS.map((state) => {
          const items = rows.filter((row) => row.state === state);
          if (items.length === 0) return null;
          return (
            <div key={state} className="board-group">
              <h2 className="board-head" data-move={`head:${state}`}>
                <span>{t(HEADING[state])}</span>
                <span>{items.length}</span>
              </h2>
              {items.map(({ session }) => {
                const title = session.title?.trim() || t("untitledSession");
                const project = session.projectName?.trim() || t("noProject");
                const approval = approvals.find(
                  (item) => item.sessionId === session.id && item.status === "pending"
                );
                const sentence = sentenceOf(session, state, approval, t, lang);
                // The tail names the project and the agent; only the sentence shortens when the row is narrow.
                const tail = ` · ${project} · ${AGENT_LABELS[session.agentType]}`;
                const elapsed = elapsedText(session, now, lang, t);
                const retrying = Boolean(retryingSessions[session.id]);
                return (
                  <article key={session.id} className="srow" data-sid={session.id}>
                    <button
                      type="button"
                      className="srow-hit"
                      onClick={() => onSelectSession(session.id)}
                      title={title}
                    >
                      <span className="srow-dot">
                        <i className={`dot ${DOT[state]}`} aria-hidden="true" />
                      </span>
                      <span className="srow-main">
                        <span className="srow-title">{title}</span>
                        <span className="srow-sub" title={`${sentence}${tail}`}>
                          <span className="srow-sentence">{sentence}</span>
                          <span className="srow-tail">{tail}</span>
                        </span>
                      </span>
                      <span className="srow-time" title={t("elapsedSince", { t: elapsed })}>
                        <b>{elapsed}</b>
                        <span>{t("since")}</span>
                      </span>
                    </button>
                    {state === "failed" && !isReadOnlyAgent(session.agentType) && (
                      <div className="srow-actions">
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={retrying}
                          onClick={() => void onRetrySession(session.id)}
                        >
                          {retrying ? t("retrying") : t("retry")}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          );
        })}
        {others.length > 0 && (
          <div className={`board-fold${folded ? "" : " is-open"}`} ref={foldRef} data-move="fold">
            <button
              type="button"
              className="board-fold-toggle"
              aria-expanded={!folded}
              onClick={() => setFolded((value) => !value)}
            >
              <IconChevron size={12} open={!folded} />
              <span>{foldLabel}</span>
            </button>
            {/* The folded rows stay in the page so the fold opens and closes smoothly,
                and leave the tab order while they are hidden */}
            <div className="board-fold-body" inert={folded}>
              <div>
                {others.map((session) => {
                  const title = session.title?.trim() || t("untitledSession");
                  // A folded session is finished or idle; the mark keeps them apart.
                  const mark = session.status === "completed" ? "dot dot-completed" : "dot dot-idle";
                  return (
                    <div key={session.id} className="fold-row" data-sid={session.id}>
                      <button
                        type="button"
                        className="fold-hit"
                        onClick={() => onSelectSession(session.id)}
                        title={title}
                      >
                        <i className={mark} aria-hidden="true" />
                        <span className="fold-title">{title}</span>
                        <span className="fold-summary" title={foldSummary(session, lang)}>
                          {foldSummary(session, lang)}
                        </span>
                        <span className="fold-time">
                          {formatRelativeTime(session.lastActivityAt ?? session.updatedAt, lang, now)}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => void onArchiveSession(session.id)}
                      >
                        {t("archive")}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
