import type { FetchImpl } from "../../src/marketplace";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ProjectRecord, type TtsModelKey } from "@thinnytt/shared";
import { ClaudeAdapter } from "../../src/adapters/claude";
import { HermesAdapter } from "../../src/adapters/hermes";
import { ZCodeAdapter } from "../../src/adapters/zcode";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../../src/adapters/types";
import type { AgentSkillRoot } from "../../src/skills";
import { ThinnyDatabase } from "../../src/db";
import { AssistantSupervisor } from "../../src/assistant";
import { ThinnyOrchestrator } from "../../src/orchestrator";
import { ProjectFoundAddresses } from "../../src/project-found-addresses";
import { ProjectServers } from "../../src/project-servers";
import type { LinkReader } from "../../src/routine-pages";
import type { GoalVerifyRunner } from "../../src/goal-verifier";
import { TtsEngine, TtsError } from "../../src/tts";
import { createDaemonServer, type DaemonServerHandle } from "../../src/server";
import type { RemoteAccess } from "../../src/remote-access";
import { FakeWorker, makeTtsEngine, type TtsEngineFixture } from "./ttsEngine";

/** An agent that ends each turn at once, and keeps what it was asked: nothing real is launched. */
export class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** What this quiet agent can do: runnable unattended, the rest as overridden by the test. */
  public readonly capabilities: AgentCapabilities;
  /** True for the one quiet agent that takes the definitions of subagents, as the real one. */
  public acceptsInlineSubagents: boolean;
  /** Every prompt and every model this agent was started with, in order. */
  public readonly turns: Array<{ prompt: string; model: string | null; subagents: StartTurnOptions["subagents"]; pluginDirs?: StartTurnOptions["pluginDirs"] }> = [];
  /** The roots of skills this agent reads beside `.agents/skills`, given at construction. */
  public readonly skillRoots?: (cwd: string, home: string) => AgentSkillRoot[];
  /** The files of credentials this agent names, given at construction. */
  public readonly credentialFiles?: (home: string) => string[];

  public constructor(
    agentType: AgentType,
    overrides: Partial<AgentCapabilities> = {},
    skillRoots?: (cwd: string, home: string) => AgentSkillRoot[],
    credentialFiles?: (home: string) => string[],
  ) {
    this.agentType = agentType;
    this.capabilities = { ...DEFAULT_CAPABILITIES, unattended: true, ...overrides };
    this.acceptsInlineSubagents = agentType === "claude";
    this.skillRoots = skillRoots;
    this.credentialFiles = credentialFiles;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/agent", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.turns.push({ prompt: opts.prompt, model: opts.model ?? null, subagents: opts.subagents, ...(opts.pluginDirs?.length ? { pluginDirs: opts.pluginDirs } : {}) });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: "Done.", summary: "Done." }),
    };
  }
}

/**
 * The roots of skills a quiet agent answers, those its real adapter answers: a test that reads
 * skills through the orchestrator sees the folders of the tools as in production.
 */
function quietSkillRoots(agentType: AgentType): ((cwd: string, home: string) => AgentSkillRoot[]) | undefined {
  const real: AgentAdapter | undefined =
    agentType === "claude" ? new ClaudeAdapter() : agentType === "zcode" ? new ZCodeAdapter() : undefined;
  return real?.skillRoots?.bind(real);
}

/**
 * The files of credentials a quiet agent answers, those its real adapter answers for the home of
 * the test. The answer is fixed to that home whatever home is asked: the orchestrator flattens
 * its lists over the home of the daemon, and a test must read nothing of the real home, so the
 * quiet agent answers the files of the false home of the test instead.
 */
function quietCredentialFiles(agentType: AgentType, home: string): ((home: string) => string[]) | undefined {
  const real: AgentAdapter | undefined =
    agentType === "claude"
      ? new ClaudeAdapter({ home })
      : agentType === "zcode"
        ? new ZCodeAdapter({ home })
        : agentType === "hermes"
          ? new HermesAdapter({ home })
          : undefined;
  const bound = real?.credentialFiles?.bind(real);
  return bound ? () => bound(home) : undefined;
}

export interface QuietServer {
  db: ThinnyDatabase;
  orchestrator: ThinnyOrchestrator;
  /** The quiet agents, by type: their `turns` say what was sent. */
  adapters: Partial<Record<AgentType, QuietAdapter>>;
  /** The assistant the server runs, for its tools to be called without a model. */
  assistant: AssistantSupervisor;
  baseUrl: string;
  headers: Record<string, string>;
  /** The engine of the voice, on a temporary home: no test reads or writes the real one. */
  tts: TtsEngine;
  /** The second ear of this daemon, closed until a test starts it. */
  ear: RemoteAccess;
  /** The worker the engine talks to right now: its `requests` say what was sent. */
  ttsFake: FakeWorker;
  /** Makes the environment and the given models of the voice look installed. */
  markTtsReady(keys: TtsModelKey[]): void;
  /** Calls the API with the token of the daemon. */
  call(method: string, path: string, body?: unknown): Promise<Response>;
  /** Registers a project on a folder made for the test. */
  project(name: string): { record: ProjectRecord; path: string };
  /** The link the skills of a project point at: a temporary one, so that no test writes the home. */
  baseSkillsLink: string;
  stop(): Promise<void>;
}

/** A daemon on an empty base, with six quiet agents, on a port chosen by the system. */
export async function startQuietServer(
  options: {
    skillBaseDir?: string;
    fetchImpl?: FetchImpl;
    /** The daemon builds its own assistant, as in production, and wires what it needs behind it. */
    ownAssistant?: boolean;
    /** The real ThinnyAdapter is left to the orchestrator, wired as the daemon wires it. */
    realThinny?: boolean;
    /**
     * The home the quiet agents of the tools answer for their own folders: skills and files of
     * credentials. The home of the daemon when omitted.
     */
    agentHome?: string;
    /**
     * The folder the transcripts of the built-in agent live in. Without it the orchestrator
     * builds its adapter on the home of the daemon, and a turn of a test would write there.
     */
    thinnySessionsDir?: string;
    /** The local servers of the projects, on the machine of a test. Built for real when omitted. */
    projectServers?: ProjectServers;
    /** The addresses the folders of the projects declare. Built for real when omitted. */
    projectFound?: ProjectFoundAddresses;
    /** Flags merged into every quiet adapter, on top of a runnable and reading default. */
    capabilities?: Partial<AgentCapabilities>;
    /** Agents of the test, in place of the quiet ones of the same type. */
    adapters?: Partial<Record<AgentType, AgentAdapter>>;
    /** Where the pages of the scheduled tasks are written: a folder of the test when omitted. */
    routinesDir?: string;
    /** Reads the links of the pages. Null when omitted: a test asks no page unless it gives its reader. */
    linkFetch?: LinkReader | null;
    /** Clock of the orchestrator, for the tasks and the wakes of a test. */
    now?: () => number;
    /** Verifier of the objectives of a test, in place of the one that runs a shell command. */
    verifyRunner?: GoalVerifyRunner;
    /** The interface the second ear listens on. `127.0.0.1` keeps it to this machine. */
    remoteHostname?: string;
    /**
     * The link the skills of a project point at. A temporary one when omitted: the daemon writes
     * it at each start, and a test must never write the home.
     */
    baseSkillsLink?: string;
  } = {},
): Promise<QuietServer> {
  const db = new ThinnyDatabase(":memory:");
  // Every agent is quiet, none is left to the real adapter: a reading here asks the fixtures of
  // the tests, never the stores of the tools of this Mac. `realThinny` leaves the built-in agent
  // to the orchestrator, which builds the real one the way the daemon wires it.
  const realThinny = options.realThinny === true;
  const capabilities = { discovery: true, ...options.capabilities };
  // Without the option, the home the quiet tools answer for is a false home of the test, not
  // the home of the daemon: nothing of the real home is ever named.
  const dirs: string[] = [];
  const agentHome = options.agentHome ?? mkdtempSync(join(tmpdir(), "thinny-quiet-home-"));
  dirs.push(agentHome);
  const routinesDir = options.routinesDir ?? mkdtempSync(join(tmpdir(), "thinny-quiet-routines-"));
  if (options.routinesDir === undefined) dirs.push(routinesDir);
  const baseSkillsHome = options.baseSkillsLink === undefined ? mkdtempSync(join(tmpdir(), "thinny-quiet-base-")) : null;
  if (baseSkillsHome) dirs.push(baseSkillsHome);
  const baseSkillsLink = options.baseSkillsLink ?? join(baseSkillsHome!, "base-skills");
  const adapters = {
    // Runnable unattended, as the real one is once its loop has landed (Task 8).
    ...(realThinny ? {} : { thinny: new QuietAdapter("thinny", capabilities) }),
    claude: new QuietAdapter("claude", capabilities, quietSkillRoots("claude"), quietCredentialFiles("claude", agentHome)),
    zcode: new QuietAdapter("zcode", capabilities, quietSkillRoots("zcode"), quietCredentialFiles("zcode", agentHome)),
    hermes: new QuietAdapter("hermes", capabilities, undefined, quietCredentialFiles("hermes", agentHome)),
    acp: new QuietAdapter("acp", capabilities),
    // Read without driving it, as the real one: no order, no schedule.
    codex: new QuietAdapter("codex", { ...capabilities, unattended: false }),
    ...options.adapters,
  };
  const clock = {
    ...(options.now ? { now: options.now } : {}),
    ...(options.verifyRunner ? { verifyRunner: options.verifyRunner } : {}),
    routinesDir,
    linkFetch: options.linkFetch ?? null,
  };
  let orchestrator: ThinnyOrchestrator;
  if (options.skillBaseDir) {
    dirs.push(options.skillBaseDir);
    const { SkillBase } = await import("../../src/skill-base");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters,
      fetchImpl: options.fetchImpl,
      skillBase: new SkillBase(options.skillBaseDir),
      buildStamp: null,
    ...clock,
    baseSkillsLink,
    ...(options.thinnySessionsDir ? { thinnySessionsDir: options.thinnySessionsDir } : {}),
  });
  } else {
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters,
      fetchImpl: options.fetchImpl,
      buildStamp: null,
      ...clock,
      baseSkillsLink,
      ...(options.thinnySessionsDir ? { thinnySessionsDir: options.thinnySessionsDir } : {}),
    });
  }
  await orchestrator.init();
  const assistant = new AssistantSupervisor(orchestrator, { memory: true });
  const ttsFixture: TtsEngineFixture = makeTtsEngine({ settings: () => db.getSettings() });
  // The installation of the engine is replaced: it answers at once when the fake says "ok", and
  // waits until the owner cancels when it says "never", so a test holds the server in the state
  // it needs without a real download. The engine keeps the flag of the installation inside
  // itself, so the replacement writes it through the same fields its own install would.
  const internals = ttsFixture.engine as unknown as {
    installing: boolean;
    installController: AbortController | null;
    lastError: { code: string; message: string } | null;
    progress: unknown;
    emit(): unknown;
  };
  ttsFixture.engine.install = async (): Promise<void> => {
    if (internals.installing) throw new TtsError("install_running", "An installation is already running.", 409);
    const controller = new AbortController();
    internals.installing = true;
    internals.lastError = null;
    internals.progress = null;
    internals.installController = controller;
    internals.emit();
    try {
      if (ttsFixture.fake.installResult === "never") {
        await new Promise<void>((resolve) => {
          controller.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }
    } catch (err) {
      const code = err instanceof TtsError ? err.code : "internal";
      const message = err instanceof Error ? err.message : String(err);
      internals.lastError = { code, message };
      throw new TtsError(code, message, code === "install_cancelled" ? 409 : 503);
    } finally {
      internals.installing = false;
      internals.installController = null;
      internals.emit();
    }
  };
  const handle: DaemonServerHandle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    uiDir: "",
    orchestrator,
    // An assistant handed over is taken as it is: the daemon builds one only when asked.
    ...(options.ownAssistant ? {} : { assistant }),
    ...(options.projectServers ? { projectServers: options.projectServers } : {}),
    ...(options.projectFound ? { projectFound: options.projectFound } : {}),
    computerUseSocket: false,
    tts: ttsFixture.engine,
    ...(options.remoteHostname ? { remoteHostname: options.remoteHostname } : {}),
  });
  const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };
  return {
    db,
    orchestrator,
    // An agent of the test stands in for a quiet one: the tests that read `turns` give no agent.
    adapters: adapters as Partial<Record<AgentType, QuietAdapter>>,
    assistant: options.ownAssistant ? handle.assistant : assistant,
    baseUrl: handle.baseUrl,
    headers,
    tts: ttsFixture.engine,
    ear: handle.remote,
    baseSkillsLink,
    get ttsFake() {
      return ttsFixture.fake;
    },
    markTtsReady: (keys: TtsModelKey[]) => {
      // Every preset speech speaks with the CustomVoice model, so it is always among the models marked.
      ttsFixture.markReady(keys.includes("custom_voice") ? keys : ["custom_voice", ...keys]);
    },
    call: (method, path, body) => fetch(`${handle.baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    project: (name) => {
      const path = mkdtempSync(join(tmpdir(), `thinny-${name}-`));
      dirs.push(path);
      const record = db.upsertProject({ name, path, defaultAgent: "claude", gitBranch: null });
      return { record, path };
    },
    stop: async () => {
      await handle.stop();
      ttsFixture.cleanup();
      await orchestrator.shutdown();
      for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    },
  };
}
