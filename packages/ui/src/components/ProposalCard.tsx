import React, { useState } from "react";
import {
  ARTCRAFT_DESTRUCTIVE_TEXT,
  ARTCRAFT_GATE_TEXT,
  OPEN_CONNECTOR_DESTRUCTIVE_TEXT,
  OPEN_CONNECTOR_DESTRUCTIVE_TEXT_BEFORE_PLUGINS,
  OPEN_CONNECTOR_GATE_TEXT,
  OPEN_CONNECTOR_GATE_TEXT_BEFORE_PLUGINS,
  type ApprovalRequest,
  type PendingProposal,
} from "@thinnytt/shared";
import { AGENT_LABELS, labelColon, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { artcraftCallLines } from "../artcraftCall";
import { openConnectorCallLines } from "../openConnectorCall";
import { describeTiming } from "../scheduleLabels";
import { IconAlert, IconCheck } from "./Icons";
import { IconShield } from "./NodIcons";
import { PathText, tildePath } from "./PathText";

export interface ProposalCardProps {
  proposal: PendingProposal;
  lang: UiLang;
  onDecide: (id: string, accepted: boolean) => Promise<void>;
}

/**
 * The rule a waiting tool cites, in the language of the console. The rules ThinnyTT makes by
 * itself for OpenConnector and for ArtCraft are written in English in the daemon: they are said
 * here in the words of the page. A rule of the owner is shown as the owner wrote it.
 */
export function proposalRuleText(lang: UiLang, ruleText: string): string {
  // A card that waits since before the services outside took the page Plugins cites the former sentence.
  if (ruleText === OPEN_CONNECTOR_DESTRUCTIVE_TEXT || ruleText === OPEN_CONNECTOR_DESTRUCTIVE_TEXT_BEFORE_PLUGINS) {
    return ntr(lang, "proposalGateOpenConnectorDestructive");
  }
  if (ruleText === OPEN_CONNECTOR_GATE_TEXT || ruleText === OPEN_CONNECTOR_GATE_TEXT_BEFORE_PLUGINS) {
    return ntr(lang, "proposalGateOpenConnector");
  }
  if (ruleText === ARTCRAFT_DESTRUCTIVE_TEXT) return ntr(lang, "proposalGateArtCraftDestructive");
  if (ruleText === ARTCRAFT_GATE_TEXT) return ntr(lang, "proposalGateArtCraft");
  return ruleText;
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

  // A call of OpenConnector waits with its account and its input: the card shows both.
  const call = proposal.openConnectorCall ? openConnectorCallLines(lang, proposal.openConnectorCall) : null;
  // A call on a Craft app of ArtCraft waits with its app, its tool and its folder: the card shows the three.
  const craft = proposal.artcraftCall ? artcraftCallLines(lang, proposal.artcraftCall) : null;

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
        <IconShield size={14} />
        <b>{heading}</b>
        {proposal.agentType && (
          <span className="nod-chip">{AGENT_LABELS[proposal.agentType]}</span>
        )}
      </div>

      <p className="nod-action-card-title">{proposal.title}</p>
      {proposal.ruleText ? (
        <p className="nod-action-card-detail">
          {ntr(lang, "proposalRuleLabel")}
          {labelColon(lang)}
          {proposalRuleText(lang, proposal.ruleText)}
        </p>
      ) : (
        proposal.detail &&
        proposal.detail.trim() !== proposal.title.trim() && (
          <p className="nod-action-card-detail">{proposal.detail}</p>
        )
      )}
      {/* A call of OpenConnector shows what the owner says yes to: the account, and the input as it leaves. */}
      {call && (
        <div className="nod-action-card-call">
          <p className="nod-action-card-meta">{call.account}</p>
          {call.input ? (
            <>
              <p className="nod-action-card-meta">{ntr(lang, "proposalCallInput")}</p>
              <pre className="nod-action-card-args">{call.input}</pre>
            </>
          ) : (
            <p className="nod-action-card-meta">{ntr(lang, "proposalCallNoInput")}</p>
          )}
          {call.more && <p className="nod-action-card-meta">{call.more}</p>}
        </div>
      )}
      {/* A call on a Craft app shows what the owner says yes to: the app, the tool, the folder it will run in, and the input as it leaves. */}
      {craft && (
        <div className="nod-action-card-call">
          <p className="nod-action-card-meta">{craft.app}</p>
          <p className="nod-action-card-meta">{craft.tool}</p>
          {craft.root && (
            <p className="nod-action-card-meta">
              {ntr(lang, "proposalCraftRoot")} <span className="is-code" title={craft.root}><PathText value={tildePath(craft.root)} /></span>
            </p>
          )}
          {craft.input ? (
            <>
              <p className="nod-action-card-meta">{ntr(lang, "proposalCallInput")}</p>
              <pre className="nod-action-card-args">{craft.input}</pre>
            </>
          ) : (
            <p className="nod-action-card-meta">{ntr(lang, "proposalCallNoInput")}</p>
          )}
          {craft.more && <p className="nod-action-card-meta">{craft.more}</p>}
        </div>
      )}
      {proposal.timing && (
        <p className="nod-action-card-meta">{describeTiming(proposal.timing, lang)}</p>
      )}

      <div className="nod-action-card-foot">
        {expired ? (
          <span className="nod-action-settled t-idle">{ntr(lang, "proposalExpired")}</span>
        ) : state === "confirmed" ? (
          <span className="nod-action-settled t-completed">
            <IconCheck size={14} /> {ntr(lang, "proposalConfirmed")}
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
        <IconAlert size={14} />
        <b>{ntr(lang, "approvalCardTitle")}</b>
        <span className="nod-chip">{AGENT_LABELS[approval.agentType]}</span>
        <span className="nod-chip is-code">{approval.toolName}</span>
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
            className="btn btn-sm"
            onClick={() => onOpenSession(approval.sessionId)}
          >
            {ntr(lang, "taskStackOpen")}
          </button>
        )}
      </div>
    </section>
  );
};
