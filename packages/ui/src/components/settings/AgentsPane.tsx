import React, { useEffect, useState } from "react";
import {
  AGENT_MODEL_PRESETS,
  DEFAULT_SETTINGS,
  TURN_IDLE_LINES,
  type AgentMatrixEntry,
  type AgentModelMap,
  type AgentType,
  type ThinnySettings,
} from "@thinnytt/shared";
import { api } from "../../api";
import { AGENT_LABELS, useLang, useT } from "../../i18n";
import { str } from "../../settingsStrings";
import { CapabilityMatrix } from "./CapabilityMatrix";
import { SubagentsGroup } from "./SubagentsGroup";
import { SpecialistsGroup } from "./SpecialistsGroup";
import {
  AGENT_TYPES,
  SelectRow,
  SettingBlock,
  SettingGroup,
  SwitchRow,
  TextField,
  agentLabel,
  useSettings,
  useStr,
} from "./primitives";

/** The agents whose model the console can pass at launch. */
const MODEL_AGENTS = ["claude", "zcode", "hermes"] as const;

/** The programs that launch an agent; the runtime of ZCode (Node) stands apart. */
const PROGRAM_AGENTS = ["claude", "zcode", "hermes"] as const;

/** The shares of the context window offered as the line of a compaction. */
const COMPACT_LINES: readonly number[] = [30, 40, 50, 60, 70, 80];

/** The models of the agents with one of them replaced; the others keep theirs. */
function withModel(
  models: Partial<AgentModelMap> | undefined,
  agent: (typeof MODEL_AGENTS)[number],
  value: string,
): AgentModelMap {
  return {
    claude: models?.claude ?? "",
    zcode: models?.zcode ?? "",
    hermes: models?.hermes ?? "",
    acp: models?.acp ?? "",
    codex: models?.codex ?? "",
    thinny: models?.thinny ?? "",
    [agent]: value,
  };
}

/** The programs with one of them replaced; the others keep theirs. */
export function withProgram(
  programs: ThinnySettings["agentBinaries"] | undefined,
  key: keyof ThinnySettings["agentBinaries"],
  value: string,
): ThinnySettings["agentBinaries"] {
  return { ...DEFAULT_SETTINGS.agentBinaries, ...programs, [key]: value };
}

/**
 * The page Agents: the agent a new session starts with, the model each agent starts with, the
 * command of the ACP agent, the programs that launch them, what the daemon found, the mode of
 * authorization of every agent, what each agent declares (with one line when an agent waits for
 * the model of the assistant), the built-in agent and its model, and the specialists.
 */
export const AgentsPane: React.FC<{ onOpenProviders?: () => void }> = ({ onOpenProviders }) => {
  const t = useT();
  const lang = useLang();
  const [subagentRevision, setSubagentRevision] = useState(0);
  const s = useStr();
  const { settings, agents, change, status } = useSettings();
  const acpCommand = settings.acpCommand ?? "";
  // The line kept in the settings stands in the list even when it is not one offered.
  const compactLine = settings.autoCompactPercent ?? DEFAULT_SETTINGS.autoCompactPercent;
  const compactLines = Array.from(new Set([...COMPACT_LINES, compactLine]))
    .filter((percent) => percent > 0)
    .sort((a, b) => a - b);
  // The line of the silence that ends a turn, offered with the others kept in the settings.
  const idleLine = settings.turnIdleTimeoutMinutes ?? DEFAULT_SETTINGS.turnIdleTimeoutMinutes;
  const idleLines = Array.from(new Set([...TURN_IDLE_LINES, idleLine]))
    .filter((minutes) => minutes > 0)
    .sort((a, b) => a - b);

  // The agent a new session starts with, when it is the one the daemon could not find. The tab
  // wears a dot for it: the pane says the same, in words, where the reader lands.
  const wanted = agents.find((agent) => agent.agentType === settings.defaultAgent);
  const defaultAgentMissing =
    wanted !== undefined &&
    !wanted.installed &&
    !(wanted.agentType === "acp" && !acpCommand.trim());
  // Codex is read from its app: the table of the detection says so under its heading, once found.
  const codexInstalled = agents.some((agent) => agent.agentType === "codex" && agent.installed);

  // What each agent declares it does, read from the daemon while the pane shows. Until it
  // answered, the group holds nothing: the table of the detection above still says what it found.
  const [matrix, setMatrix] = useState<AgentMatrixEntry[]>([]);
  const [matrixUnavailable, setMatrixUnavailable] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .getAgents()
      .then((entries) => {
        if (live) setMatrix(entries);
      })
      .catch(() => {
        // The daemon did not answer: the group says so in one line, and nothing else moves.
        if (live) setMatrixUnavailable(true);
      });
    return () => {
      live = false;
    };
  }, []);

  // The reason the daemon gave an agent of the matrix, or null while it has not answered. The
  // list of the detection carries no reason: the table joins on the type of the agent to read it.
  const matrixReasonOf = (type: AgentType): string | null =>
    matrix.find((entry) => entry.agentType === type)?.reason ?? null;
  // An agent of the matrix waits for the model of the assistant: the page says it in one line,
  // with the way out.
  const matrixWaitsForModel = matrix.some((entry) => entry.reason === "no-model");

  return (
    <div className="settings-column">
      {defaultAgentMissing && (
        <p className="notice notice-err" role="status">
          {str(lang, "agentMissingNotice", { agent: agentLabel(wanted.agentType, t) })}
        </p>
      )}
      <SettingGroup title={s("agentDefaultSection")} hint={s("defaultAgentDesc")}>
        <SelectRow
          id="set-default-agent"
          label={t("defaultAgent")}
          value={settings.defaultAgent}
          options={AGENT_TYPES.map((type) => ({ value: type, label: agentLabel(type, t) }))}
          onChange={(value) => void change({ defaultAgent: value as AgentType })}
        />
      </SettingGroup>

      <SettingGroup title={t("agentModelsSection")} hint={s("agentModelDesc")}>
        {MODEL_AGENTS.map((agentKey) => {
          const presets = status.catalog?.agents?.[agentKey] ?? AGENT_MODEL_PRESETS[agentKey] ?? [];
          const current = settings.agentModels?.[agentKey] ?? "";
          const options = [
            { value: "", label: t("cliDefaultModel") },
            ...presets.map((preset) => ({ value: preset, label: preset })),
          ];
          if (current && !presets.includes(current)) options.push({ value: current, label: current });
          return (
            <SelectRow
              key={agentKey}
              id={`set-agent-model-${agentKey}`}
              label={AGENT_LABELS[agentKey]}
              value={current}
              options={options}
              onChange={(value) => void change({ agentModels: withModel(settings.agentModels, agentKey, value) })}
            />
          );
        })}
        <TextField
          id="set-acp-command"
          label={t("acpCommandLabel")}
          description={s("acpCommandDesc")}
          value={acpCommand}
          placeholder={t("acpCommandPlaceholder")}
          mono
          onCommit={(next) => change({ acpCommand: next.trim() })}
        />
      </SettingGroup>

      <SettingGroup title={t("compactionSection")} hint={s("compactionDesc")}>
        <SelectRow
          id="set-auto-compact"
          label={t("compactionLine")}
          value={String(compactLine)}
          options={[
            { value: "0", label: t("compactionOff") },
            ...compactLines.map((percent) => ({
              value: String(percent),
              label: lang === "fr" ? `${percent} %` : `${percent}%`,
            })),
          ]}
          onChange={(value) => void change({ autoCompactPercent: Number(value) })}
        />
      </SettingGroup>

      <SettingGroup title={t("turnIdleSection")} hint={s("turnIdleDesc")}>
        <SelectRow
          id="set-turn-idle"
          label={t("turnIdleLine")}
          value={String(idleLine)}
          options={[
            { value: "0", label: t("turnIdleOff") },
            ...idleLines.map((minutes) => ({
              value: String(minutes),
              label: minutes === 1 ? t("turnIdleMinute", { n: 1 }) : t("turnIdleMinutes", { n: minutes }),
            })),
          ]}
          onChange={(value) => void change({ turnIdleTimeoutMinutes: Number(value) })}
        />
        <SwitchRow
          id="set-auto-retry"
          label={t("autoRetryLine")}
          description={s("autoRetryDesc")}
          checked={settings.autoRetryFailedTurns ?? DEFAULT_SETTINGS.autoRetryFailedTurns}
          onChange={(enabled) => void change({ autoRetryFailedTurns: enabled })}
        />
        <SwitchRow
          id="set-routine-wakes"
          label={t("routineWakesLine")}
          description={s("routineWakesDesc")}
          checked={settings.routineWakes ?? DEFAULT_SETTINGS.routineWakes}
          onChange={(enabled) => void change({ routineWakes: enabled })}
        />
      </SettingGroup>

      <SettingGroup title={s("agentProgramsSection")} hint={s("agentProgramsHint")}>
        {PROGRAM_AGENTS.map((agentKey) => (
          <TextField
            key={agentKey}
            id={`set-agent-binary-${agentKey}`}
            label={s("agentProgramLabel", { agent: AGENT_LABELS[agentKey] })}
            value={settings.agentBinaries?.[agentKey] ?? ""}
            placeholder={DEFAULT_SETTINGS.agentBinaries[agentKey]}
            onCommit={(next) => change({ agentBinaries: withProgram(settings.agentBinaries, agentKey, next.trim()) })}
          />
        ))}
        <TextField
          id="set-agent-binary-node"
          label={s("agentNodeProgram")}
          description={s("agentNodeProgramDesc")}
          value={settings.agentBinaries?.node ?? ""}
          placeholder={DEFAULT_SETTINGS.agentBinaries.node}
          onCommit={(next) => change({ agentBinaries: withProgram(settings.agentBinaries, "node", next.trim()) })}
        />
      </SettingGroup>

      <SettingGroup
        title={t("agentDetection")}
        hint={codexInstalled ? s("codexReadOnlyNote") : undefined}
      >
        <SettingBlock flush>
          <div className="set-scroll">
            <table className="table set-table">
              <colgroup>
                <col style={{ width: "22%" }} />
                <col style={{ width: "22%" }} />
                <col style={{ width: "44%" }} />
                <col style={{ width: "12%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">{t("agent")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">{t("binaryPath")}</th>
                  <th scope="col">{t("acpColumn")}</th>
                </tr>
              </thead>
              <tbody>
                {agents.length === 0 ? (
                  <tr>
                    <td>{t("none")}</td>
                    <td className="t-idle">{t("unknown")}</td>
                    <td className="t-idle">{t("noDetectionReport")}</td>
                    <td className="t-idle">{t("no")}</td>
                  </tr>
                ) : (
                  agents.map((agent) => {
                    const unconfiguredAcp = agent.agentType === "acp" && !agent.installed && !acpCommand.trim();
                    // The daemon found the agent but it waits for the model of the assistant:
                    // the status says what it waits for, and waits quietly, without an error.
                    const waitsForModel = !agent.installed && matrixReasonOf(agent.agentType) === "no-model";
                    return (
                      <tr key={agent.agentType}>
                        <td>{agentLabel(agent.agentType, t)}</td>
                        <td>
                          <span
                            className={
                              agent.installed ? "t-completed" : unconfiguredAcp || waitsForModel ? "t-idle" : "t-error"
                            }
                          >
                            {agent.installed
                              ? t("installed")
                              : unconfiguredAcp
                                ? t("notConfigured")
                                : waitsForModel
                                  ? s("noModelStatus")
                                  : t("missing")}
                          </span>
                        </td>
                        <td>
                          <div className="clip" title={agent.binaryPath ?? ""}>
                            {/* Installed with no path is no defect: the daemon is its own program.
                                The same holds while it waits for the model of the assistant: there
                                is never a binary to find for the built-in agent. */}
                            {agent.binaryPath ||
                              (unconfiguredAcp
                                ? t("notConfigured")
                                : agent.installed || waitsForModel
                                  ? s("agentBinaryBuiltIn")
                                  : t("notFound"))}
                            {agent.version ? ` (${agent.version})` : ""}
                          </div>
                        </td>
                        <td>
                          <span className={agent.acpAvailable ? "t-completed" : "t-idle"}>
                            {agent.acpAvailable ? t("yes") : t("no")}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </SettingBlock>
      </SettingGroup>

      {/* The mode of every agent comes before what each one declares: it is the first choice of the page */}
      <SettingGroup title={s("approvalsModeSection")}>
        <SelectRow
          id="set-agent-approvals"
          label={s("approvalsModeLabel")}
          description={s("approvalsModeDesc")}
          value={settings.agentApprovals}
          options={[
            { value: "full", label: s("approvalsModeFull") },
            { value: "ask", label: s("approvalsModeAsk") },
          ]}
          onChange={(value) => void change({ agentApprovals: value as ThinnySettings["agentApprovals"] })}
        />
      </SettingGroup>

      <SettingGroup title={s("agentMatrixSection")} hint={s("agentMatrixDesc")}>
        {matrixUnavailable ? (
          // The daemon did not answer: the line takes the place of the table, so the group is
          // never a title and a silence. The muted note of the page, announced as an alert.
          <p className="set-note" role="alert">
            {s("agentMatrixUnavailable")}
          </p>
        ) : matrix.length > 0 ? (
          <>
            <CapabilityMatrix agents={matrix} lang={lang} />
            {matrixWaitsForModel && (
              <p className="set-note">
                {onOpenProviders ? (
                  <>
                    {`${s("noModelMatrixNote")} `}
                    <button type="button" className="mini-btn" onClick={onOpenProviders}>
                      {s("tabProviders")}
                    </button>
                  </>
                ) : (
                  `${s("noModelMatrixNote")} ${s("noModelMatrixGo")}`
                )}
              </p>
            )}
          </>
        ) : null}
      </SettingGroup>

      <SettingGroup title={s("builtinSection")}>
        <TextField
          id="set-thinny-model"
          label={s("builtinModelLabel")}
          description={s("builtinModelDesc")}
          value={settings.thinnyModel ?? ""}
          mono
          onCommit={(next) => change({ thinnyModel: next.trim() })}
        />
        <p className="set-note">{s("builtinChannelDesc")}</p>
        <SettingBlock>
          <p className="set-note">
            <strong>{s("builtinMcpLabel")}</strong>
            {` ${s("builtinMcpDesc")}`}
          </p>
          {settings.thinnyMcpServers.length === 0 ? (
            <p className="set-note">{s("builtinMcpEmpty")}</p>
          ) : (
            settings.thinnyMcpServers.map((server) => (
              <div key={server.name} className="thinny-mcp-row">
                <code className="mono">{server.name}</code>
                <code className="mono t-idle">{[server.command, ...server.args].join(" ")}</code>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => change({ thinnyMcpServers: settings.thinnyMcpServers.filter((other) => other.name !== server.name) })}
                >
                  {s("builtinMcpRemove")}
                </button>
              </div>
            ))
          )}
        </SettingBlock>
      </SettingGroup>

      <SpecialistsGroup onSubagentCreated={() => setSubagentRevision((value) => value + 1)} />
      <SubagentsGroup revision={subagentRevision} showInlineCap={settings.subagentContextMode === "all"}>
        <SelectRow
          id="set-subagent-context-mode"
          label={s("subagentContextMode")}
          description={s("subagentContextModeDesc")}
          value={settings.subagentContextMode}
          options={[
            { value: "all", label: s("subagentContextAll") },
            { value: "delegated", label: s("subagentContextDelegated") },
          ]}
          onChange={(value) => {
            if (value === "all" || value === "delegated") void change({ subagentContextMode: value });
          }}
        />
      </SubagentsGroup>
    </div>
  );
};
