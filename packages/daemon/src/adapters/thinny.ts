/**
 * The adapter of the agent built into ThinnyTT: the daemon runs it itself, on
 * the provider and the key of the chat of the assistant, with its own tools of
 * files, search and shell, and with the MCP servers a turn hands it. The turn
 * is the loop of `thinny-agent/loop.ts`; this file holds what a turn is given
 * and what the daemon reads back of its sessions. The key of the route goes to
 * the client of models and nowhere else: never in an event, an error, a
 * summary or a line of a transcript.
 */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { craftAbsoluteArgs, craftPathsOutsideRoot, craftSchemaTakesPath } from "@thinnytt/shared";
import { DEFAULT_CAPABILITIES } from "@thinnytt/shared";
import type { AgentAvailability, AgentCapabilities, ThinnySettings } from "@thinnytt/shared";
import { computerUseMcpToolMutates } from "../computer-use-mcp";
import { COMPUTER_USE_MCP_NAME } from "../computer-use-ipc";
import { CRAFT_SESSION_TOOL_MAX } from "../artcraft";
import { craftToolOperation } from "../policy-guard";
import { createLlmClient } from "../llm-client";
import { runAgentTurn } from "../thinny-agent/loop";
import { StdioMcpClient, mcpToolsOf } from "../thinny-agent/mcp-client";
import type { McpPreparedArgs, McpToolsOptions } from "../thinny-agent/mcp-client";
import { builtinModel } from "../thinny-agent/model-route";
import { openTranscript } from "../thinny-agent/transcript";
import { createFileTools } from "../thinny-agent/tools/files";
import { createSearchTools } from "../thinny-agent/tools/search";
import { createShellTool } from "../thinny-agent/tools/shell";
import { createWebTools } from "../thinny-agent/tools/web";
import type { AgentModelClient, AgentModelRoute } from "../thinny-agent/types";
import type {
  AgentAdapter,
  DiscoveryRequest,
  DiscoveredSession,
  McpServerSpec,
  SessionOpening,
  StartTurnOptions,
  TurnCallbacks,
  TurnHandle,
  TurnResult,
} from "./types";
import { buildToolResultEvent } from "./types";

/**
 * How long the start of the server of Computer Use may wait for its handshake
 * (Ruling P3-c): above the longest action of Computer Use plus a batch of
 * 300 s. The other servers keep the default of the client.
 */
const COMPUTER_USE_START_TIMEOUT_MS = 330_000;

/** What the adapter of the built-in agent is given. */
export interface ThinnyAdapterOptions {
  /** The route of the chat of the assistant: the provider, the key, the model. Null when none. */
  resolveRoute: () => Promise<AgentModelRoute | null>;
  /**
   * The settings the turn reads: the mode of authorization (when the turn carries none), the
   * model of the built-in agent, whether its actions on the screen of Computer Use ask first
   * (Ruling P3-f), and whether the calls of ArtCraft that modify do the same. Read again at
   * each decision of a turn, so a toggle applies to the next call.
   */
  getSettings: () => Pick<ThinnySettings, "agentApprovals" | "thinnyModel"> &
    Partial<Pick<ThinnySettings, "computerUseRequireApproval" | "artcraftMutatingAllowed">>;
  /** The client of models of a turn. Left out: the client of the daemon, on the route. */
  createClient?: (route: AgentModelRoute) => AgentModelClient;
  /** The folder the transcripts live in. Left out: `<home>/.thinnytt/sessions/thinny/`. */
  sessionsDir?: string;
  /**
   * The files of credentials the other tools keep, read again at each turn and handed to the
   * classifier, so a command that reads a key of another tool is refused before it runs. Left
   * out, the list is empty and no file of a tool is a secret for the tools of this file.
   */
  credentialFiles?: () => string[];
  /**
   * The folders outside the project that the tools of files and of search read without asking:
   * those ThinnyTT itself briefs the turn from (its base of skills). Read again at each turn.
   * Left out, every folder outside the project asks.
   */
  readRoots?: () => string[];
}

/** A session id is a UUID, as the store of transcripts demands before it touches the disk. */
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ThinnyAdapter implements AgentAdapter {
  public readonly agentType = "thinny" as const;

  /** The built-in agent alone carries the channel of the daemon on every turn. */
  public acceptsAdminChannel(): boolean {
    return true;
  }
  /** Every flag the built-in agent truly holds: it runs alone, it streams, it asks, it takes the servers of a turn. */
  public readonly capabilities: AgentCapabilities = {
    ...DEFAULT_CAPABILITIES,
    resume: true,
    streaming: true,
    approvals: true,
    contextGauge: true,
    mcpServers: true,
    deniedTools: true,
    unattended: true,
    selfSufficient: true,
  };
  /** The folder the transcripts of its sessions live in: one file of JSON lines by session. */
  public readonly sessionsDir: string;

  private readonly options: ThinnyAdapterOptions;
  /** The files of credentials of the other tools, read again at each turn. Empty by default. */
  private readonly readCredentialFiles: () => string[];

  public constructor(options: ThinnyAdapterOptions) {
    this.options = options;
    this.readCredentialFiles = options.credentialFiles ?? (() => []);
    this.sessionsDir = options.sessionsDir ?? join(homedir(), ".thinnytt", "sessions", "thinny");
  }

  /** Installed when a route of model exists: the agent has no binary of its own on the disk. */
  public async detect(): Promise<AgentAvailability> {
    const route = await this.options.resolveRoute();
    return { agentType: this.agentType, installed: route !== null, binaryPath: null, acpAvailable: false, version: "1.0.0" };
  }

  /** No route, no turn: the console sends to the settings of the assistant. */
  public async unavailableReason(): Promise<string | null> {
    return (await this.options.resolveRoute()) === null ? "no-model" : null;
  }

  /** The agent keeps no session outside the daemon: its sessions are those the daemon ran. */
  public async discoverSessions(request: DiscoveryRequest = {}): Promise<DiscoveredSession[]> {
    void request;
    return [];
  }

  /** The first order of a session, read from its transcript for a title. Null when none is kept. */
  public async readSessionOpening(nativeSessionId: string): Promise<SessionOpening | null> {
    // The same test the transcript applies on the way in, before any path is joined: a strange
    // id names no file of this folder, and no file outside it is read.
    if (!SESSION_ID_PATTERN.test(nativeSessionId)) return null;
    const file = join(this.sessionsDir, `${nativeSessionId}.jsonl`);
    if (!existsSync(file)) return null;
    try {
      const transcript = openTranscript(this.sessionsDir, nativeSessionId);
      const text = transcript.firstUserText();
      return text === null ? null : { text, parentTitle: null };
    } catch {
      return null;
    }
  }

  /** The agent keeps no subagent: every session is a main one. */
  public async readSessionParents(nativeSessionIds: readonly string[]): Promise<Map<string, string | null>> {
    return new Map(nativeSessionIds.map((id) => [id, null]));
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const controller = new AbortController();
    // A signal the caller holds ends the turn too, and is released when it ends.
    const relay = (): void => controller.abort();
    if (opts.signal?.aborted) controller.abort();
    opts.signal?.addEventListener("abort", relay, { once: true });
    const resultPromise = this.turn(opts, controller);
    void resultPromise.finally(() => opts.signal?.removeEventListener("abort", relay));
    return {
      handle: {
        cancel: async () => {
          controller.abort();
          await resultPromise;
        },
      },
      resultPromise,
    };
  }

  // -------------------------------------------------------------------------
  // The turn.
  // -------------------------------------------------------------------------

  /** One turn, in a promise that never rejects: every failure is a result. */
  private async turn(opts: StartTurnOptions, controller: AbortController): Promise<TurnResult> {
    try {
      const route = await this.options.resolveRoute();
      if (route === null) {
        return {
          ok: false,
          nativeSessionId: null,
          outputText: "",
          summary: "",
          error: "No model is configured for the built-in agent: choose a provider for the assistant in the settings.",
        };
      }
      const settings = this.options.getSettings();
      const client = this.options.createClient
        ? this.options.createClient(route)
        : this.defaultClient(route);
      // The model of the turn: what the session asks for, else the setting, else the strong model
      // of the provider. Never the light model of the chat that the label of the route carries.
      const model = builtinModel(route, settings.thinnyModel, opts.model ?? "");
      // The files of credentials are read again at each turn: what the other tools keep may
      // change while the daemon runs.
      const credentialFiles = this.readCredentialFiles();
      // The folders ThinnyTT itself briefs the turn from are read without asking, whatever the mode.
      const readRoots = this.options.readRoots?.() ?? [];
      // The mode of the turn, else of the settings. The loop keeps the words of the built-in
      // agent: "full" never asks, "ask" does.
      const mode = opts.approvals ?? settings.agentApprovals;
      const approvals: "ask" | "never" = mode === "full" ? "never" : "ask";
      const tools = [
        ...createFileTools({ credentialFiles, readRoots }),
        ...createSearchTools({ credentialFiles, readRoots }),
        createShellTool({ approvals: () => approvals, credentialFiles }),
        ...createWebTools(),
      ];
      const clients: StdioMcpClient[] = [];
      try {
        // The servers of the turn start before the loop, so their tools ride with the request.
        for (const spec of opts.mcpServers ?? []) {
          try {
            const mcp = await StdioMcpClient.start(spec, {
              signal: controller.signal,
              ...(spec.name === COMPUTER_USE_MCP_NAME ? { timeoutMs: COMPUTER_USE_START_TIMEOUT_MS } : {}),
            });
            // A helper of ArtCraft that lists more tools than a session carries is closed at once:
            // the chat of the assistant still reaches it through its four tools of discovery.
            if (spec.craftApp && mcp.tools.length > CRAFT_SESSION_TOOL_MAX) {
              await mcp.close();
              this.reportCraftTooLarge(opts.callbacks, spec, mcp.tools.length);
              continue;
            }
            clients.push(mcp);
            tools.push(...mcpToolsOf(spec.name, mcp, this.mcpToolsOptionsFor(spec, opts.cwd)));
          } catch (error) {
            this.reportServerFailure(opts.callbacks, spec, error);
          }
        }
        const outcome = await runAgentTurn({
          route,
          client,
          tools,
          nativeSessionId: opts.nativeSessionId,
          cwd: opts.cwd,
          prompt: opts.prompt,
          model,
          autoCompactPercent: opts.autoCompactPercent ?? null,
          approvals,
          deniedTools: opts.deniedTools,
          callbacks: opts.callbacks,
          signal: controller.signal,
          sessionsDir: this.sessionsDir,
          home: homedir(),
        });
        return outcome.result;
      } finally {
        // Every server ends with the turn: on an answer, on a cancellation, on an error.
        for (const mcp of clients.splice(0)) {
          await mcp.close();
        }
      }
    } catch (error) {
      // An exception of the loop never escapes: the turn ends, the daemon reads a result.
      return {
        ok: false,
        nativeSessionId: null,
        outputText: "",
        summary: "",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** The client of models of the daemon, on the route of the chat of the assistant. */
  private defaultClient(route: AgentModelRoute): AgentModelClient {
    return createLlmClient({
      providerId: route.providerId,
      apiKey: route.apiKey,
      ...(route.baseUrl ? { baseUrl: route.baseUrl } : {}),
    });
  }

  /**
   * What the tools of one server of a turn may ask before they run (Ruling
   * P3-f): for the server of Computer Use alone, and only while the setting
   * `computerUseRequireApproval` holds, the tools that act on the screen ask
   * the owner, with the reason the card of approval shows. The setting is
   * read again at each decision, so a toggle during a turn applies to the
   * next call. The tools that only read run, and every other server runs
   * without approval, as before.
   */
  private mcpToolsOptionsFor(spec: McpServerSpec, cwd: string | undefined): McpToolsOptions {
    if (spec.craftApp) return this.craftToolsOptionsFor(spec.craftApp, cwd);
    if (spec.name !== COMPUTER_USE_MCP_NAME) return {};
    return {
      asks: (toolName: string): string | null => {
        if (this.options.getSettings().computerUseRequireApproval !== true) return null;
        if (!computerUseMcpToolMutates(toolName)) return null;
        return (
          `Asks: "${toolName}" acts on your screen. ` +
          "You asked to be asked before each action of the built-in agent on the screen."
        );
      },
    };
  }

  /**
   * What the tools of a helper of ArtCraft ask, and how their arguments leave.
   * A tool that modifies asks the owner, and the question is mandatory as the
   * one of Computer Use, until `artcraftMutatingAllowed` is ticked; a tool that
   * reads runs. A helper is started without a working folder of its own: every
   * path of a call is made absolute against the folder of the session, and one
   * that falls outside is refused before it leaves. The apps that carry flags
   * of folders refuse by themselves what this did not see.
   */
  private craftToolsOptionsFor(appId: string, cwd: string | undefined): McpToolsOptions {
    const home = homedir();
    const realPath = (path: string): string => {
      try {
        return realpathSync(path);
      } catch {
        return path;
      }
    };
    return {
      asks: (_toolName: string, tool): string | null => {
        if (this.options.getSettings().artcraftMutatingAllowed === true) return null;
        const operation = craftToolOperation(tool.name, tool.annotations, craftSchemaTakesPath(tool.inputSchema));
        if (operation === "read") return null;
        return operation === "destructive"
          ? `Asks: "${appId}.${tool.name}" is a tool of a Craft app that destroys data. ` +
              "You asked to be asked before each ArtCraft tool that destroys data."
          : `Asks: "${appId}.${tool.name}" is a tool of a Craft app that modifies a document or a file. ` +
              "You asked to be asked before each ArtCraft tool that modifies.";
      },
      prepareArgs: (_tool, args): McpPreparedArgs => {
        if (!cwd) return { refusal: "the session has no folder for a Craft app to work in." };
        const outside = craftPathsOutsideRoot(args, cwd, home, realPath);
        if (outside.length > 0) return { refusal: `"${outside[0]}" is a path outside the folder of this session.` };
        return { args: craftAbsoluteArgs(args, cwd, home) };
      },
    };
  }

  /**
   * A helper of ArtCraft that lists too many tools for a session is said on a
   * card of tool result, as a server that cannot start is: the model made no
   * call for it, so no tool_call is invented. The turn goes on without it.
   */
  private reportCraftTooLarge(callbacks: TurnCallbacks, spec: McpServerSpec, count: number): void {
    callbacks.onMessage?.(
      buildToolResultEvent({
        toolName: spec.name,
        toolCallId: `mcp-craft-${randomUUID()}`,
        output:
          `${spec.name} lists ${count} tools, more than the ${CRAFT_SESSION_TOOL_MAX} a session carries: it was not attached. ` +
          "The chat of the assistant still reaches it through artcraft_call_tool.",
        isError: true,
      }),
    );
  }

  /**
   * A server that cannot start is told on a card of tool result alone: the
   * model made no call for it, so no tool_call is invented. The turn goes on
   * with the tools it holds.
   */
  private reportServerFailure(callbacks: TurnCallbacks, spec: McpServerSpec, error: unknown): void {
    const why = error instanceof Error ? error.message : String(error);
    callbacks.onMessage?.(
      buildToolResultEvent({
        toolName: spec.name,
        toolCallId: `mcp-start-${randomUUID()}`,
        output: why,
        isError: true,
      }),
    );
  }
}
