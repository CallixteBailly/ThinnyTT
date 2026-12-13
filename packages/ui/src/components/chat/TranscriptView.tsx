import React from "react";
import { IconAlert, IconProgress } from "../Icons";
import { useT, type TKey } from "../../i18n";
import { readSkillNote } from "../../skillTools";
import { ChatMarkdown } from "./ChatMarkdown";
import { CopyButton } from "./MessageActions";
import { ReasoningBlock } from "./ReasoningBlock";
import { ToolGroup } from "./ToolGroup";
import { formatClock, turnText, type AgentTurn, type TranscriptTurn } from "./transcript";
import { withFileLinks } from "./textLinks";
import { ChatActionsContext, useChatActions, type ChatActions } from "./ChatActions";

type Translate = (key: TKey, vars?: Record<string, string | number>) => string;

/** A note written for the interface is translated; the others are shown as the daemon wrote them. */
export function showNote(text: string, t: Translate): string {
  const skills = readSkillNote(text);
  return skills ? t("skillNoteOffered", { names: skills.join(", ") }) : text;
}

interface TranscriptViewProps {
  turns: TranscriptTurn[];
  /** True while the session is running. */
  running: boolean;
  /** True when the last turn failed: its error block then offers to retry. */
  failed: boolean;
  retrying?: boolean;
  onRetry?: () => void | Promise<void>;
  /** The agent turns that wrote a report page the report tab can show: their card opens it. */
  reportTurnIds?: ReadonlySet<string>;
}

const AgentTurnView: React.FC<{
  turn: AgentTurn;
  isLast: boolean;
  running: boolean;
  failed: boolean;
  retrying: boolean;
  onRetry?: () => void | Promise<void>;
}> = ({ turn, isLast, running, failed, retrying, onRetry }) => {
  const t = useT();
  const live = turn.parts.some(
    (part) => (part.type === "reasoning" && part.live) || (part.type === "text" && part.streaming)
  );
  const text = live ? "" : turnText(turn);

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
              <div key={part.id} className="msg-error" role="alert">
                <span className="msg-error-glyph" aria-hidden="true">
                  <IconAlert size={14} />
                </span>
                <pre className="msg-error-text">{part.text}</pre>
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
            );
          default:
            return (
              <p key={part.id} className="msg-note">
                {showNote(part.text, t)}
              </p>
            );
        }
      })}

      {isLast && running && !live && (
        <div className="msg-working" role="status">
          <span className="msg-working-glyph" aria-hidden="true">
            <IconProgress size={14} />
          </span>
          <span>{t("waitingForAgent")}</span>
        </div>
      )}

      {text && (
        <div className="msg-actions">
          <CopyButton text={text} label="copyReply" showLabel />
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
  retrying = false,
  onRetry,
  reportTurnIds,
}) => {
  const parentActions = useChatActions();
  const { onOpenFile, onLoadSpill, onOpenTurnReport } = parentActions;
  const t = useT();
  const lastTurnIndex = turns.length - 1;

  // A turn that wrote a report page offers to open that page: it gets the action of its own. Only
  // the turns the report tab can show count, so the button never leads nowhere.
  const turnActions = (turn: AgentTurn): ChatActions | null => {
    if (!onOpenTurnReport || !reportTurnIds?.has(turn.id)) return null;
    return { onOpenFile, onLoadSpill, onOpenReport: () => onOpenTurnReport(turn.id) };
  };

  return (
    <div className="chat">
      {turns.map((turn, index) => {
        if (turn.type === "user") {
          const clock = formatClock(turn.createdAt);
          return (
            <article key={turn.id} className="msg-user">
              <div className="msg-user-bubble">{withFileLinks(turn.text, onOpenFile)}</div>
              {clock && (
                <time className="msg-time" dateTime={turn.createdAt}>
                  {clock}
                </time>
              )}
            </article>
          );
        }
        if (turn.type === "note") {
          return (
            <p key={turn.id} className="msg-note">
              {showNote(turn.text, t)}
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
