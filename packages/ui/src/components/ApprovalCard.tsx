import React, { useId } from "react";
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
  // The two controls are bound to what they decide: the group names the tool that asks, the
  // buttons point at the description of the call.
  const descriptionId = useId();
  const who = `${agentLabel ? `${agentLabel} / ` : ""}${toolName}`;

  return (
    <div className="approval" role="alert">
      <div className="approval-head">
        <span className="approval-glyph" aria-hidden="true">
          <IconAlert size={14} />
        </span>
        <span className="approval-tool">{who}</span>
        <span className="approval-state">{t("approvalNeeded")}</span>
      </div>
      {description.trim() && (
        <div id={descriptionId} className="approval-desc">
          {description}
        </div>
      )}
      <div className="approval-actions" role="group" aria-label={who}>
        <button
          type="button"
          className="btn"
          disabled={disabled}
          aria-describedby={description.trim() ? descriptionId : undefined}
          onClick={() => void onDeny()}
        >
          {t("deny")}
        </button>
        <button
          type="button"
          className="btn btn-go"
          disabled={disabled}
          aria-describedby={description.trim() ? descriptionId : undefined}
          onClick={() => void onAllow()}
        >
          {t("allow")}
        </button>
      </div>
    </div>
  );
};
