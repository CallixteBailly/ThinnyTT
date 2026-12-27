import React, { useEffect, useState } from "react";
import { IconAlert, IconProgress } from "../Icons";
import { useLang, useT, type TKey, type UiLang } from "../../i18n";
import { recoveryNote } from "../../failureLine";
import { readSkillNote } from "../../skillTools";
import { formatElapsed } from "../../simpleBoard";
import { ChatMarkdown } from "./ChatMarkdown";
import { CopyButton } from "./MessageActions";
import { ReasoningBlock } from "./ReasoningBlock";
import { ToolGroup } from "./ToolGroup";
import { formatClock, lastHeardAt, turnText, type AgentTurn, type TranscriptTurn } from "./transcript";
import { withFileLinks } from "./textLinks";
import { agentWords } from "../../projectUtils";
import { withSlashBreaks } from "../PathText";
import { ChatActionsContext, useChatActions, type ChatActions } from "./ChatActions";

type Translate = (key: TKey, vars?: Record<string, string | number>) => string;

/** A note written for the interface is translated; the others are shown as the daemon wrote them. */
export function showNote(text: string, t: Translate, lang?: UiLang): string {
  const skills = readSkillNote(text);
  if (skills) return t("skillNoteOffered", { names: skills.join(", ") });
  return lang ? (recoveryNote(text, lang) ?? text) : text;
}

interface TranscriptViewProps {
  turns: TranscriptTurn[];
  /** True while the session is running. */
  running: boolean;
  /** True when the last turn failed: its error block then offers to retry. */
  failed: boolean;
  /** Why the session is in error, when the daemon read its cause: the error block of the last turn says it. */
  cause?: string | null;
  retrying?: boolean;
  onRetry?: () => void | Promise<void>;
  /** The agent turns that wrote a report page the report tab can show: their card opens it. */
  reportTurnIds?: ReadonlySet<string>;
}

/** The ring of the waiting line turns by one quarter turn each time this many milliseconds passes. */
const RING_STEP_MS = 200;
/** How often the waiting line counts again how long nothing was written. */
const COUNT_TICK_MS = 1000;

/** True when the reader asked for less motion: the ring then stays still and only the count changes. */
const keepsStill = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The line of a turn at work that has shown nothing yet. Its ring turns and the line counts how
 * long nothing was written, so a long step reads as work in progress and not as a page gone still.
 */
const WaitingLine: React.FC<{ heardAt: string | null }> = ({ heardAt }) => {
  const t = useT();
  const lang = useLang();
  const [turns] = useState(() => !keepsStill());
  const [quarter, setQuarter] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      if (turns) setQuarter((step) => (step + 1) % 4);
    }, turns ? RING_STEP_MS : COUNT_TICK_MS);
    return () => clearInterval(timer);
  }, [turns]);

  const heardMs = heardAt ? Date.parse(heardAt) : NaN;
  const quietMs = Number.isNaN(heardMs) ? null : Math.max(0, now - heardMs);

  return (
    <div className="msg-working">
      <span className="msg-working-glyph" aria-hidden="true" style={{ transform: `rotate(${quarter * 90}deg)` }}>
        <IconProgress size={14} />
      </span>
      <span role="status">{t("waitingForAgent")}</span>
      {quietMs !== null && (
        // The count changes every second: it stays out of the status region, or a screen reader would read it again and again.
        <span className="msg-working-quiet" aria-hidden="true">
          {t("agentQuietFor", { elapsed: formatElapsed(quietMs, lang, t) })}
        </span>
      )}
    </div>
  );
};

const AgentTurnView: React.FC<{
  turn: AgentTurn;
  isLast: boolean;
  running: boolean;
  failed: boolean;
  retrying: boolean;
  onRetry?: () => void | Promise<void>;
  /** When something was last written before this turn: the waiting line counts its silence from there. */
  heardAt: string | null;
  /** Why the session is in error, when the daemon read its cause. */
  cause: string | null;
}> = ({ turn, isLast, running, failed, retrying, onRetry, heardAt, cause }) => {
  const t = useT();
  const lang = useLang();
  const live = turn.parts.some(
    (part) => (part.type === "reasoning" && part.live) || (part.type === "text" && part.streaming)
  );
  const text = live ? "" : turnText(turn);
  const clock = formatClock(turn.createdAt);

  return (
    <article className="msg-agent">
      {turn.parts.map((part) => {
        switch (part.type) {
          case "reasoning":
            return <ReasoningBlock key={part.id} text={part.text} live={part.live} durationMs={part.durationMs} />;
          case "tools":
            return <ToolGroup key={part.id} calls={part.calls} sessionRunning={running} />;
          case "text":
            return <ChatMarkdown key={part.id} text={part.text} streaming={part.streaming} />;
          case "error":
            return (
              <React.Fragment key={part.id}>
                {isLast && cause && <p className="msg-error-cause">{cause}</p>}
                <div className="msg-error" role="alert">
                  <span className="msg-error-glyph" aria-hidden="true">
                    <IconAlert size={14} />
                  </span>
                  <pre className="msg-error-text">{withSlashBreaks(agentWords(part.text, lang))}</pre>
                  {isLast && failed && onRetry && (
                    <button
                      type="button"
                      className="btn btn-sm msg-error-retry"
                      disabled={retrying}
                      onClick={() => void onRetry()}
                    >
                      {retrying ? t("retrying") : t("retry")}
                    </button>
                  )}
                </div>
              </React.Fragment>
            );
          default:
            return (
              <p key={part.id} className="msg-note">
                {showNote(part.text, t, lang)}
              </p>
            );
        }
      })}

      {isLast && running && !live && <WaitingLine heardAt={heardAt} />}

      {/* The foot of a reply is the foot of the thread of Discuter (`.nod-msg-foot`): one quiet
          line of 24 px with the time of the turn and the way to copy it. */}
      {text && (
        <div className="nod-msg-foot">
          {clock && (
            <time className="nod-msg-time" dateTime={turn.createdAt}>
              {clock}
            </time>
          )}
          <CopyButton text={text} label="copyReply" />
        </div>
      )}
    </article>
  );
};

/** The conversation of a session: your messages as bubbles, each agent turn as one block. */
export const TranscriptView: React.FC<TranscriptViewProps> = ({
  turns,
  running,
  failed,
  cause = null,
  retrying = false,
  onRetry,
  reportTurnIds,
}) => {
  const parentActions = useChatActions();
  const { onOpenFile, onLoadSpill, onOpenTurnReport, onOpenSession } = parentActions;
  const t = useT();
  const lang = useLang();
  const lastTurnIndex = turns.length - 1;

  // A turn that wrote a report page offers to open that page: it gets the action of its own. Only
  // the turns the report tab can show count, so the button never leads nowhere. The way to a
  // subagent stays, so the cards of such a call keep their button on every turn.
  const turnActions = (turn: AgentTurn): ChatActions | null => {
    if (!onOpenTurnReport || !reportTurnIds?.has(turn.id)) return null;
    return { onOpenFile, onLoadSpill, onOpenReport: () => onOpenTurnReport(turn.id), onOpenSession };
  };

  return (
    <div className="chat">
      {turns.map((turn, index) => {
        if (turn.type === "user") {
          const clock = formatClock(turn.createdAt);
          // The order of the owner is the bubble of the thread of Discuter (`.nod-msg.is-user`): it
          // comes forward one step, keeps clear of the left edge, and its time stands under it.
          return (
            <article key={turn.id} className="nod-msg is-user">
              <div className="nod-msg-body">
                <p className="nod-msg-plain">{withFileLinks(turn.text, onOpenFile)}</p>
              </div>
              <div className="nod-msg-foot">
                <span className="vh">{lang === "fr" ? "Vous" : "You"}</span>
                {clock && (
                  <time className="nod-msg-time" dateTime={turn.createdAt}>
                    {clock}
                  </time>
                )}
              </div>
            </article>
          );
        }
        if (turn.type === "note") {
          return (
            <p key={turn.id} className="msg-note">
              {showNote(turn.text, t, lang)}
            </p>
          );
        }
        const view = (
          <AgentTurnView
            key={turn.id}
            turn={turn}
            isLast={index === lastTurnIndex}
            running={running}
            failed={failed}
            retrying={retrying}
            onRetry={onRetry}
            heardAt={index === lastTurnIndex && running ? lastHeardAt(turns, index) : null}
            cause={index === lastTurnIndex ? cause : null}
          />
        );
        // The provider stays around every turn, with or without an action of its own: a turn that
        // gains its card when its run ends must not be mounted anew, or its open groups would close.
        return (
          <ChatActionsContext.Provider key={turn.id} value={turnActions(turn) ?? parentActions}>
            {view}
          </ChatActionsContext.Provider>
        );
      })}
    </div>
  );
};
