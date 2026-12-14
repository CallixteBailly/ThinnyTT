import React, { useState } from "react";
import type { ApprovalRequest, PendingProposal } from "@thinnytt/shared";
import { AGENT_LABELS, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { describeTiming } from "../scheduleLabels";
import { IconAlert, IconCheck } from "./Icons";
import { IconShield } from "./NodIcons";

export interface ProposalCardProps {
  proposal: PendingProposal;
  lang: UiLang;
  onDecide: (id: string, accepted: boolean) => Promise<void>;
}

/**
 * Interactive confirmation card inside the chat stream (inspired by Nod's ApprovalChoiceCard).
 * Lets the user confirm or decline a proposed schedule creation, deletion, or autonomous mission
 * with a single click, executing the same server-enforced confirmation path.
 */
export const ProposalCard: React.FC<ProposalCardProps> = ({ proposal, lang, onDecide }) => {
  const [state, setState] = useState<"waiting" | "working" | "confirmed" | "declined">("waiting");
  const expired = Date.now() >= proposal.expiresAt && state === "waiting";

  const heading =
    proposal.kind === "create"
      ? ntr(lang, "proposalTitleCreate")
      : proposal.kind === "delete"
        ? ntr(lang, "proposalTitleDelete")
        : proposal.kind === "tool"
          ? ntr(lang, "proposalTitleTool")
          : ntr(lang, "proposalTitleMission");

  const decide = async (accepted: boolean) => {
    if (state !== "waiting" || expired) return;
    setState("working");
    try {
      await onDecide(proposal.id, accepted);
      setState(accepted ? "confirmed" : "declined");
    } catch {
      setState("waiting");
    }
  };

  return (
    <section className="nod-action-card" aria-label={heading}>
      <div className="nod-action-card-head">
        <IconShield size={15} />
        <b>{heading}</b>
        {proposal.agentType && (
          <span className="nod-chip">{AGENT_LABELS[proposal.agentType]}</span>
        )}
      </div>

      <p className="nod-action-card-title">{proposal.title}</p>
      {proposal.ruleText ? (
        <p className="nod-action-card-detail">
          {ntr(lang, "proposalRuleLabel")} : {proposal.ruleText}
        </p>
      ) : (
        proposal.detail &&
        proposal.detail.trim() !== proposal.title.trim() && (
          <p className="nod-action-card-detail">{proposal.detail}</p>
        )
      )}
      {proposal.timing && (
        <p className="nod-action-card-meta">{describeTiming(proposal.timing, lang)}</p>
      )}

      <div className="nod-action-card-foot">
        {expired ? (
          <span className="nod-action-settled t-idle">{ntr(lang, "proposalExpired")}</span>
        ) : state === "confirmed" ? (
          <span className="nod-action-settled t-completed">
            <IconCheck size={13} /> {ntr(lang, "proposalConfirmed")}
          </span>
        ) : state === "declined" ? (
          <span className="nod-action-settled t-idle">{ntr(lang, "proposalDeclined")}</span>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-go btn-sm"
              disabled={state === "working"}
              onClick={() => void decide(true)}
            >
              {state === "working" ? ntr(lang, "proposalWorking") : ntr(lang, "proposalConfirm")}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={state === "working"}
              onClick={() => void decide(false)}
            >
              {ntr(lang, "proposalDecline")}
            </button>
          </>
        )}
      </div>
    </section>
  );
};

export interface InlineApprovalCardProps {
  approval: ApprovalRequest;
  lang: UiLang;
  onResolve: (id: string, decision: "allow" | "deny") => Promise<void>;
  onOpenSession?: (sessionId: string) => void;
}

/** Compact inline permission approval card for Simple mode chat. */
export const InlineApprovalCard: React.FC<InlineApprovalCardProps> = ({
  approval,
  lang,
  onResolve,
  onOpenSession,
}) => {
  const [busy, setBusy] = useState(false);

  const act = async (decision: "allow" | "deny") => {
    setBusy(true);
    try {
      await onResolve(approval.id, decision);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="nod-action-card" aria-label={ntr(lang, "approvalCardTitle")}>
      <div className="nod-action-card-head">
        <IconAlert size={15} />
        <b>{ntr(lang, "approvalCardTitle")}</b>
        <span className="nod-chip">{AGENT_LABELS[approval.agentType]}</span>
        <span className="nod-chip">{approval.toolName}</span>
      </div>

      <p className="nod-action-card-detail">{approval.description || approval.toolName}</p>

      <div className="nod-action-card-foot">
        <button
          type="button"
          className="btn btn-go btn-sm"
          disabled={busy}
          onClick={() => void act("allow")}
        >
          {ntr(lang, "approvalCardAllow")}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-danger"
          disabled={busy}
          onClick={() => void act("deny")}
        >
          {ntr(lang, "approvalCardDeny")}
        </button>
        {onOpenSession && (
          <button
            type="button"
            className="mini-btn"
            onClick={() => onOpenSession(approval.sessionId)}
          >
            {ntr(lang, "taskStackOpen")}
          </button>
        )}
      </div>
    </section>
  );
};
