import React from "react";
import {
  CAPABILITY_KEYS,
  type AgentMatrixEntry,
  type CapabilityKey,
} from "@thinnytt/shared";
import { AGENT_LABELS, tr, type UiLang } from "../../i18n";
import { str, type SettingsStringKey } from "../../settingsStrings";

/** The string of the settings that names each capability of the matrix, in the order it is shown. */
const CAPABILITY_LABELS: Record<CapabilityKey, SettingsStringKey> = {
  discovery: "capDiscovery",
  resume: "capResume",
  streaming: "capStreaming",
  thinking: "capThinking",
  approvals: "capApprovals",
  contextGauge: "capContextGauge",
  usage: "capUsage",
  mcpServers: "capMcpServers",
  deniedTools: "capDeniedTools",
  skills: "capSkills",
  unattended: "capUnattended",
  selfSufficient: "capSelfSufficient",
};

/**
 * The matrix of the capabilities, on the page Agents of the settings: one line by capability, one
 * column by agent the daemon found, a mark where the agent holds the capability and a dash where
 * it does not. It reads its words from `lang` alone, without a context, so it renders on the
 * server as in a test. The marks are drawn in CSS, never a pictograph: a filled circle in the mark
 * of the success for a capability held, a plain hyphen in the muted ink for one not held. Both
 * marks carry `role="img"`, so their label of the page is the name a screen reader says after the
 * capability; on a span without a role an `aria-label` is ignored.
 */
export const CapabilityMatrix: React.FC<{ agents: AgentMatrixEntry[]; lang: UiLang }> = ({
  agents,
  lang,
}) => {
  const yes = str(lang, "capYes");
  const no = str(lang, "capNo");
  const missing = tr(lang, "missing");
  // An agent this Mac has but that waits for the model of the assistant is not missing: the word
  // under its name says what it waits for. Every other agent that is not installed stays missing.
  const noModel = str(lang, "noModelStatus");
  return (
    <table className="agent-matrix">
      <thead>
        <tr>
          <th scope="col" />
          {agents.map((agent) => (
            <th scope="col" key={agent.agentType}>
              {AGENT_LABELS[agent.agentType]}
              {/* The word gets its own space, so a flat reading says "Codex Missing", not "CodexMissing". */}
              {!agent.installed && (
                <span className="agent-matrix-missing">
                  {" "}
                  {agent.reason === "no-model" ? noModel : missing}
                </span>
              )}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {CAPABILITY_KEYS.map((capability) => (
          <tr key={capability}>
            <th scope="row">{str(lang, CAPABILITY_LABELS[capability])}</th>
            {agents.map((agent) => (
              <td key={agent.agentType}>
                {agent.capabilities[capability] ? (
                  <span className="agent-matrix-yes" role="img" aria-label={yes} />
                ) : (
                  <span className="agent-matrix-no" role="img" aria-label={no}>
                    -
                  </span>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};
