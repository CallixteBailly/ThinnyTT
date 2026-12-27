import React from "react";
import type { AgentApprovals } from "@thinnytt/shared";
import type { UiLang } from "../i18n";
import { ntr } from "../nodStrings";

/** The two modes, in the order they are drawn: allow first, since it is the default. */
const MODES: readonly AgentApprovals[] = ["full", "ask"];

const WORD = { full: "approvalsFull", ask: "approvalsAsk" } as const;
const HINT = { full: "approvalsFullHint", ask: "approvalsAskHint" } as const;

interface ApprovalsModeSwitchProps {
  lang: UiLang;
  /** The mode of the settings: the one the next turns run in. */
  value: AgentApprovals;
  onChange: (mode: AgentApprovals) => void;
}

/**
 * The mode of authorization of the agents in two segments. It changes one setting: the next
 * turns of every agent run in the mode chosen, and a turn already at work keeps its own.
 */
export const ApprovalsModeSwitch: React.FC<ApprovalsModeSwitchProps> = ({ lang, value, onChange }) => (
  <div className="seg nod-approvals-seg" role="group" aria-label={ntr(lang, "approvalsGroup")}>
    {MODES.map((mode) => (
      <button
        key={mode}
        type="button"
        className={`seg-btn${value === mode ? " is-on" : ""}`}
        aria-pressed={value === mode}
        title={ntr(lang, HINT[mode])}
        onClick={() => {
          if (mode !== value) onChange(mode);
        }}
      >
        {ntr(lang, WORD[mode])}
      </button>
    ))}
  </div>
);
