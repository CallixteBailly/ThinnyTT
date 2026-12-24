import { DEFAULT_CAPABILITIES } from "@thinnytt/shared";
import type { AgentAvailability, AgentCapabilities } from "@thinnytt/shared";
import type {
  AgentAdapter,
  DiscoveryRequest,
  DiscoveredSession,
  StartTurnOptions,
  TurnHandle,
  TurnResult,
} from "./types";

/**
 * The adapter of the agent built into ThinnyTT: the daemon runs it itself, with its own key and
 * its own tools. This build holds the shape alone, so the record of the adapters compiles while
 * the loop is written; a later task (Task 8) declares the real flags and the real turn. Until
 * then nothing detects, nothing is discovered, and no turn starts.
 */
export class ThinnyAdapter implements AgentAdapter {
  public readonly agentType = "thinny" as const;
  /** Every flag stands down until Task 8 declares the real ones: the agent runs no turn yet. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: false, binaryPath: null, acpAvailable: false, version: null };
  }

  public async discoverSessions(request: DiscoveryRequest = {}): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const error = "the built-in agent is not ready in this build";
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: false, nativeSessionId: null, outputText: "", summary: error, error }),
    };
  }
}
