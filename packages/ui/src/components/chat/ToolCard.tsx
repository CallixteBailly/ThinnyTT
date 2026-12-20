import React, { useMemo, useState } from "react";
import type { ToolStatus } from "@thinnytt/shared";
import { IconAlert, IconCheck, IconChevron, IconProgress } from "../Icons";
import { useLang, useT, type TKey } from "../../i18n";
import { FileChip } from "./FileChip";
import { useChatActions } from "./ChatActions";
import { withFileLinks } from "./textLinks";
import {
  baseName,
  describeTool,
  formatToolInput,
  type ToolCategory,
  type ToolPresentation,
} from "./toolPresentation";
import { formatDuration } from "./transcript";

export type ResolvedToolStatus = "running" | "success" | "failed" | "unknown";

/**
 * A tool still marked running in a session that is not running anymore (interrupted, or a
 * session imported from the agent's own logs) has no known outcome.
 */
export function resolveToolStatus(status: ToolStatus | null | undefined, sessionRunning: boolean): ResolvedToolStatus {
  if (status === "success" || status === "failed") return status;
  if (status === "running") return sessionRunning ? "running" : "unknown";
  return "unknown";
}

const CATEGORY_KEYS: Record<ToolCategory, TKey> = {
  read: "toolCatRead",
  edit: "toolCatEdit",
  write: "toolCatWrite",
  shell: "toolCatShell",
  search: "toolCatSearch",
  web: "toolCatWeb",
  agent: "toolCatAgent",
  todo: "toolCatTodo",
  mission: "toolCatMission",
  computer: "toolCatComputer",
  other: "toolCatOther",
};

const STATE_KEYS: Record<ResolvedToolStatus, TKey | null> = {
  running: "running",
  success: "toolStateSuccess",
  failed: "toolStateFailed",
  unknown: null,
};

const STATE_CLASSES: Record<ResolvedToolStatus, string> = {
  running: "t-running",
  success: "t-completed",
  failed: "t-error",
  unknown: "t-idle",
};

function cardSubject(presentation: ToolPresentation): string {
  if (presentation.category !== "agent" || !presentation.input) return presentation.subject;
  const description = presentation.input.description;
  const extra = typeof description === "string" ? description.trim() : "";
  if (presentation.agentName && extra && extra !== presentation.agentName) {
    return `${presentation.agentName} : ${extra}`;
  }
  return presentation.subject;
}

export interface ToolCardProps {
  toolName: string | null | undefined;
  toolInput?: string | null;
  toolStatus?: ToolStatus | null;
  toolOutput?: string | null;
  /** Id of the whole output on the daemon, when the card only shows its beginning. */
  spillId?: string | null;
  filePaths?: string[] | null;
  /** Measured time from the call to its result. */
  durationMs?: number | null;
  /** Fallback label when the agent gave no tool name. */
  content?: string | null;
  /** The session this call launched as a subagent, when ThinnyTT knows it. */
  childSessionId?: string | null;
  /** True while the session is running: a call without result is then really in progress. */
  sessionRunning: boolean;
}

/** One agent tool call on a single row: category, what it acted on, outcome, and the details on demand. */
export const ToolCard: React.FC<ToolCardProps> = ({
  toolName,
  toolInput,
  toolStatus,
  toolOutput,
  spillId = null,
  filePaths,
  durationMs = null,
  content,
  childSessionId = null,
  sessionRunning,
}) => {
  const t = useT();
  const lang = useLang();
  const { onOpenFile, onLoadSpill, onOpenSession } = useChatActions();
  const presentation = useMemo(
    () => describeTool(toolName, toolInput, filePaths),
    [toolName, toolInput, filePaths]
  );
  const inputText = useMemo(() => formatToolInput(presentation.input, toolInput), [presentation.input, toolInput]);
  const status = resolveToolStatus(toolStatus, sessionRunning);
  const [fullOutput, setFullOutput] = useState<string | null>(null);
  const [fullError, setFullError] = useState(false);
  const [loadingFull, setLoadingFull] = useState(false);
  const output = fullOutput ?? toolOutput?.trim() ?? "";
  const canExpand = Boolean(spillId && onLoadSpill);

  const toggleFullOutput = async () => {
    if (!spillId || !onLoadSpill) return;
    if (fullOutput !== null) {
      setFullOutput(null);
      return;
    }
    setLoadingFull(true);
    setFullError(false);
    try {
      setFullOutput((await onLoadSpill(spillId)).trim());
    } catch {
      setFullError(true);
    } finally {
      setLoadingFull(false);
    }
  };

  const categoryLabel = t(CATEGORY_KEYS[presentation.category]);
  const namedSubject =
    presentation.subject === presentation.name && !toolName ? content?.trim() || presentation.name : cardSubject(presentation);
  // A call waits for its arguments while it starts; a finished one without a readable
  // subject falls back to what the agent wrote.
  const subject =
    namedSubject.trim() ||
    (status === "running" ? t("toolStarting") : content?.trim() || presentation.name);
  const stateLabel = STATE_KEYS[status] ? t(STATE_KEYS[status]!) : "";

  // A single file that is the whole subject is the link itself; other files are listed below.
  const subjectFile =
    presentation.files.length === 1 && presentation.subject === baseName(presentation.files[0]!)
      ? presentation.files[0]!
      : null;
  const listedFiles = subjectFile ? [] : presentation.files;
  const hasDetails = Boolean(inputText || output || listedFiles.length > 0);

  return (
    <details className={`tool-row is-${status}`}>
      <summary className="tool-row-summary" title={subject || undefined}>
        <span className="tool-glyph" aria-hidden="true">
          {status === "running" ? (
            <IconProgress size={14} />
          ) : status === "success" ? (
            <IconCheck size={14} />
          ) : status === "failed" ? (
            <IconAlert size={14} />
          ) : (
            <span className="dot dot-waiting" />
          )}
        </span>
        <span className="tool-cat">{categoryLabel}</span>
        {subjectFile ? (
          <FileChip path={subjectFile} onOpenFile={onOpenFile} />
        ) : (
          <span className="tool-subject">{subject}</span>
        )}
        <span className="tool-row-end">
          {/* A call that returns at once needs no duration: it would only be noise on the row. */}
          {typeof durationMs === "number" && durationMs >= 1000 && status !== "running" && (
            <span className="tool-duration">{formatDuration(durationMs, lang, t)}</span>
          )}
          {stateLabel && <span className={`tool-state ${STATE_CLASSES[status]}`}>{stateLabel}</span>}
          {/* The call launched a subagent: the button opens its page, not the card it sits in. */}
          {childSessionId && onOpenSession && (
            <button
              type="button"
              className="btn btn-sm tool-child"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onOpenSession(childSessionId);
              }}
            >
              {t("subagentOpen")}
            </button>
          )}
        </span>
        {hasDetails && <IconChevron size={12} className="disclosure-chevron" />}
      </summary>

      {hasDetails && (
        <div className="tool-row-body">
          {listedFiles.length > 0 && (
            <div className="tool-files">
              {listedFiles.map((file) => (
                <FileChip key={file} path={file} onOpenFile={onOpenFile} />
              ))}
            </div>
          )}
          {inputText && <pre className="tool-io">{inputText}</pre>}
          {output && (
            // File paths printed by the tool (a sub-agent listing files, a failing build) become links.
            <pre className={`tool-io tool-io-out ${status === "failed" ? "is-error" : ""} ${fullOutput !== null ? "is-full" : ""}`}>
              {withFileLinks(output, onOpenFile)}
            </pre>
          )}
          {canExpand && (
            <div className="tool-more">
              <button
                type="button"
                className="btn btn-sm"
                disabled={loadingFull}
                aria-expanded={fullOutput !== null}
                onClick={() => void toggleFullOutput()}
              >
                {loadingFull ? t("loadingDiff") : fullOutput !== null ? t("collapseOutput") : t("showFullOutput")}
              </button>
              {fullError && <span className="t-error">{t("fullOutputFailed")}</span>}
            </div>
          )}
        </div>
      )}
    </details>
  );
};
