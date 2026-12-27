import {
  DEFAULT_CAPABILITIES,
  type AgentAvailability,
  type AgentCapabilities,
  type AgentType,
} from "../../packages/shared/src/index";
import type {
  AgentAdapter,
  DiscoveredSession,
  StartTurnOptions,
  TurnCallbacks,
  TurnHandle,
  TurnResult,
} from "../../packages/daemon/src/adapters/types";

/** The words of an order that asks the agent to hold an approval. */
const WAIT_WORDS = ["attends", "wait"];
/** The words of an order that asks the agent to fail. */
const FAIL_WORDS = ["echoue", "échoue", "fail"];
/** The word of an order that asks the agent to stream for a long while. */
const LONG_WORD = "long";
/** The word of an order that streams for half a minute: a natural end a test can wait for. */
const SHORT_WORD = "trente";

/** How long the long order streams: about three minutes, the session to watch and to stop. */
const LONG_MS = 180_000;
/** The beat between two pieces of the long stream. */
const LONG_STEP_MS = 2_000;
/** The tick between two looks at the stop, so a cancel is felt within a tenth of a second. */
const LONG_TICK_MS = 100;

/** The native session id every turn of the scenario reports. */
const NATIVE_SESSION_ID = "native-rehearsal";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The agent of the rehearsal: an adapter of the type `claude`, written after the `ScenarioAdapter`
 * of the contract, with one more rule: the order decides. An order that contains `attends` (or
 * `wait`) holds an approval; `echoue` or `échoue` (or `fail`) ends in error; `long` streams for about three
 * minutes; anything else runs a plain turn: a reasoning, a tool call and its result, a text.
 */
export class RehearsalAdapter implements AgentAdapter {
  public readonly agentType: AgentType = "claude";
  /** The task runs it without its owner, and the scenario needs the approval and the reasoning. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true, approvals: true, thinking: true };

  public async detect(): Promise<AgentAvailability> {
    return { agentType: "claude", installed: true, binaryPath: "/mock/claude", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const callbacks: TurnCallbacks | undefined = opts.callbacks;
    const order = opts.prompt.toLowerCase();
    if (WAIT_WORDS.some((word) => order.includes(word))) {
      this.reason(callbacks, "Je prépare le relevé et je demande ton accord.");
      this.toolCallAndResult(callbacks);
      this.line(callbacks, "Je lis le capteur du jardin, j'ai besoin de ton accord.");
      return this.endWithApproval(callbacks);
    }
    if (FAIL_WORDS.some((word) => order.includes(word))) {
      this.reason(callbacks, "Je détaille le plan avant de le suivre.");
      const failure = "La répétition a échoué sur demande.";
      return {
        handle: { cancel: async () => undefined },
        resultPromise: Promise.resolve({ ok: false, nativeSessionId: NATIVE_SESSION_ID, outputText: "", summary: failure, error: failure }),
      };
    }
    if (order.includes(LONG_WORD)) {
      return this.endLong(callbacks);
    }
    if (order.includes(SHORT_WORD)) {
      return this.endLong(callbacks, 30_000);
    }
    this.reason(callbacks, "Je pose le contexte du tour.");
    this.toolCallAndResult(callbacks);
    const answer = "Le relevé du jardin est là.";
    this.line(callbacks, answer);
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: NATIVE_SESSION_ID, outputText: answer, summary: answer }),
    };
  }

  /** A reasoning, told alone: the orchestrator gathers the pieces into one entry. */
  private reason(callbacks: TurnCallbacks | undefined, words: string): void {
    callbacks?.onThinkingDelta?.(words);
  }

  /** A tool call and its result, tied by the same id so the transcript merges them. */
  private toolCallAndResult(callbacks: TurnCallbacks | undefined): void {
    callbacks?.onMessage?.({
      role: "assistant",
      content: "",
      kind: "tool_call",
      toolName: "search",
      toolInput: "{\"pattern\":\"niveau\"}",
      toolStatus: "running",
      toolCallId: "call-1",
    });
    callbacks?.onMessage?.({
      role: "tool",
      content: "niveau.txt: 12 cm",
      kind: "tool_result",
      toolName: "search",
      toolStatus: "success",
      toolCallId: "call-1",
      toolOutput: "niveau.txt: 12 cm",
    });
  }

  /**
   * A line of answer in the text channel, streamed as the real agents stream theirs: the
   * orchestrator gathers what was streamed into one entry and stores the output of the turn
   * only when nothing was streamed. A whole message sent through `onMessage` was stored, then
   * the output of the turn was stored again: the answer stood twice in the transcript. Each
   * line ends with a newline, so two lines of one turn stay two lines in their entry.
   */
  private line(callbacks: TurnCallbacks | undefined, content: string): void {
    callbacks?.onDelta?.(`${content}\n`);
  }

  /**
   * The end of an order that waits: the approval is asked and the turn holds there. Allowed, the
   * turn ends completed with its answer; denied, it ends completed with one line.
   */
  private endWithApproval(callbacks: TurnCallbacks | undefined): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: (async () => {
        const decision = await callbacks?.onApprovalRequest?.({
          toolName: "Bash",
          description: "Lire le capteur du jardin",
          payload: { command: "cat niveau.txt" },
        });
        const answer = decision === "deny" ? "Relevé refusé." : "Relevé fait : 12 cm.";
        this.line(callbacks, answer);
        return { ok: true, nativeSessionId: NATIVE_SESSION_ID, outputText: answer, summary: answer };
      })(),
    };
  }

  /**
   * The end of an order that runs long: a reasoning, then text streamed one piece every two
   * seconds for about three minutes, then completed. The cancel of the session cuts the stream,
   * and the cancel of the handle waits for the whole turn, result included, so the last pieces
   * and the final line are written before the daemon closes its base.
   */
  private endLong(
    callbacks: TurnCallbacks | undefined,
    holdMs: number = LONG_MS,
  ): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    let cancelled = false;
    const resultPromise = (async () => {
      this.reason(callbacks, "Je surveille le jardin et je raconte ce que je vois.");
      const start = Date.now();
      let piece = 0;
      while (!cancelled && Date.now() - start < holdMs) {
        piece += 1;
        callbacks?.onDelta?.(`Les nouvelles du jardin arrivent, la veille continue (${piece}). `);
        for (let waited = 0; waited < LONG_STEP_MS && !cancelled; waited += LONG_TICK_MS) {
          await wait(LONG_TICK_MS);
        }
      }
      const answer = "La veille du jardin s'arrete la.";
      this.line(callbacks, answer);
      return { ok: true, cancelled, nativeSessionId: NATIVE_SESSION_ID, outputText: answer, summary: answer };
    })();
    const settled = resultPromise.catch(() => undefined);
    const handle: TurnHandle = {
      cancel: async () => {
        cancelled = true;
        await settled;
      },
    };
    return { handle, resultPromise };
  }
}

/** The adapter of the rehearsal, as the daemon of the plan wires it. */
export function scenarioAdapter(): RehearsalAdapter {
  return new RehearsalAdapter();
}
