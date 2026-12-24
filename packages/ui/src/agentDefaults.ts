import type { AgentMatrixEntry, AgentType } from "@thinnytt/shared";

/**
 * The agent a new session really starts with.
 *
 * The settings name a default agent. When the daemon could not find it on this Mac and the
 * built-in agent stands ready, a session starts with the built-in agent instead, so the button
 * works with nothing else installed. The ACP agent keeps its own rule: it counts as configured
 * while the command of the settings is set, so the detection alone never moves it. And when the
 * built-in agent has no model either, the settings keep their word: nothing moves.
 *
 * The entries need no more than their type and their presence, so the agents of the console
 * state pass as they are, and a full entry of the matrix passes too.
 */
export function effectiveDefaultAgent(
  defaultAgent: AgentType,
  agents: readonly Pick<AgentMatrixEntry, "agentType" | "installed">[],
): AgentType {
  const chosen = agents.find((agent) => agent.agentType === defaultAgent);
  if (!chosen || chosen.installed || defaultAgent === "acp") return defaultAgent;
  const thinny = agents.find((agent) => agent.agentType === "thinny");
  return thinny?.installed ? "thinny" : defaultAgent;
}
