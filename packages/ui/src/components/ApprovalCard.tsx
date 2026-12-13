import React from "react";
import { IconAlert } from "./Icons";
import { useT } from "../i18n";

interface ApprovalCardProps {
  toolName: string;
  description: string;
  /** Name of the agent asking, when more than one kind of agent can be in the list. */
  agentLabel?: string;
  disabled?: boolean;
  onAllow: () => void | Promise<void>;
  onDeny: () => void | Promise<void>;
}

/** An agent stopped before running something with side effects and waits for a decision. */
export const ApprovalCard: React.FC<ApprovalCardProps> = ({
  toolName,
  description,
  agentLabel,
  disabled = false,
  onAllow,
  onDeny,
}) => {
  const t = useT();

  return (
    <div className="approval" role="alert">
      <div className="approval-head">
        <span className="approval-glyph" aria-hidden="true">
          <IconAlert size={14} />
        </span>
        <span className="approval-tool">
          {agentLabel ? `${agentLabel} / ` : ""}
          {toolName}
        </span>
        <span className="approval-state">{t("approvalNeeded")}</span>
      </div>
      {description.trim() && <div className="approval-desc">{description}</div>}
      <div className="approval-actions">
        <button type="button" className="btn" disabled={disabled} onClick={() => void onDeny()}>
          {t("deny")}
        </button>
        <button type="button" className="btn btn-go" disabled={disabled} onClick={() => void onAllow()}>
          {t("allow")}
        </button>
      </div>
    </div>
  );
};
