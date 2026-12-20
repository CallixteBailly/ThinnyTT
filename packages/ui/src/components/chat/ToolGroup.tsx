import React, { useState } from "react";
import type { SessionMessage } from "@thinnytt/shared";
import { IconAlert, IconCheck, IconChevron, IconProgress } from "../Icons";
import { useT } from "../../i18n";
import { ToolCard } from "./ToolCard";

interface ToolGroupProps {
  calls: SessionMessage[];
  /** True while the session is running: a call without result is then really in progress. */
  sessionRunning: boolean;
}

/**
 * The consecutive tool calls of one agent turn, folded under a single line that sums them up.
 * The line stays open while the calls run and whenever one of them failed, so a failure is
 * never hidden; once the reader opens or closes it, that choice stands.
 */
export const ToolGroup: React.FC<ToolGroupProps> = ({ calls, sessionRunning }) => {
  const t = useT();
  const failed = calls.filter((call) => call.toolStatus === "failed").length;
  const running = sessionRunning && calls.some((call) => call.toolStatus === "running");
  const autoOpen = running || failed > 0;
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? autoOpen;

  const toggle = (event: React.MouseEvent<HTMLElement>) => {
    // The open state lives here so the group can close itself when a run ends without a failure.
    event.preventDefault();
    setUserOpen(!open);
  };

  return (
    <details className={`tool-group${running ? " is-running" : ""}${failed > 0 ? " has-failed" : ""}`} open={open}>
      <summary className="tool-group-summary" onClick={toggle}>
        <span className="tool-group-glyph" aria-hidden="true">
          {running ? (
            <IconProgress size={14} />
          ) : failed > 0 ? (
            <IconAlert size={14} />
          ) : (
            <IconCheck size={14} />
          )}
        </span>
        <span className="tool-group-label">
          {calls.length === 1 ? t("toolCallOne") : t("toolCallMany", { n: calls.length })}
        </span>
        {failed > 0 && (
          <span className="tool-group-failed t-error">
            {failed === 1 ? t("toolFailedOne") : t("toolFailedMany", { n: failed })}
          </span>
        )}
        <IconChevron size={12} className="disclosure-chevron" />
      </summary>
      <div className="tool-group-body">
        {calls.map((call) => (
          <ToolCard
            key={call.id}
            toolName={call.toolName}
            toolInput={call.toolInput}
            toolStatus={call.toolStatus}
            toolOutput={call.toolOutput}
            spillId={call.spillId}
            filePaths={call.filePaths}
            durationMs={call.durationMs}
            content={call.content}
            childSessionId={call.childSessionId}
            sessionRunning={sessionRunning}
          />
        ))}
      </div>
    </details>
  );
};
