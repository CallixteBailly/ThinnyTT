import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ProjectRecord, type TtsModelKey } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../../src/adapters/types";
import { ThinnyDatabase } from "../../src/db";
import { JarvisSupervisor } from "../../src/jarvis";
import { ThinnyOrchestrator } from "../../src/orchestrator";
import { ProjectServers } from "../../src/project-servers";
import { TtsEngine, TtsError } from "../../src/tts";
import { createDaemonServer, type DaemonServerHandle } from "../../src/server";
import { FakeWorker, makeTtsEngine, type TtsEngineFixture } from "./ttsEngine";

/** An agent that ends each turn at once, and keeps what it was asked: nothing real is launched. */
export class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** What this quiet agent can do: runnable unattended, the rest as overridden by the test. */
  public readonly capabilities: AgentCapabilities;
  /** Every prompt and every model this agent was started with, in order. */
  public readonly turns: Array<{ prompt: string; model: string | null }> = [];

  public constructor(agentType: AgentType, overrides: Partial<AgentCapabilities> = {}) {
    this.agentType = agentType;
    this.capabilities = { ...DEFAULT_CAPABILITIES, unattended: true, ...overrides };
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/agent", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.turns.push({ prompt: opts.prompt, model: opts.model ?? null });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: "Done.", summary: "Done." }),
    };
  }
}

export interface QuietServer {
  db: ThinnyDatabase;
  orchestrator: ThinnyOrchestrator;
  /** The quiet agents, by type: their `turns` say what was sent. */
  adapters: Partial<Record<AgentType, QuietAdapter>>;
  /** The assistant the server runs, for its tools to be called without a model. */
  jarvis: JarvisSupervisor;
  baseUrl: string;
  headers: Record<string, string>;
  /** The engine of the voice, on a temporary home: no test reads or writes the real one. */
  tts: TtsEngine;
  /** The worker the engine talks to right now: its `requests` say what was sent. */
  ttsFake: FakeWorker;
  /** Makes the environment and the given models of the voice look installed. */
  markTtsReady(keys: TtsModelKey[]): void;
  /** Calls the API with the token of the daemon. */
  call(method: string, path: string, body?: unknown): Promise<Response>;
  /** Registers a project on a folder made for the test. */
  project(name: string): { record: ProjectRecord; path: string };
  stop(): Promise<void>;
}

/** A daemon on an empty base, with six quiet agents, on a port chosen by the system. */
export async function startQuietServer(
  options: {
    skillBaseDir?: string;
    /** The daemon builds its own assistant, as in production, and wires what it needs behind it. */
    ownAssistant?: boolean;
    /** The local servers of the projects, on the machine of a test. Built for real when omitted. */
    projectServers?: ProjectServers;
    /** Flags merged into every quiet adapter, on top of a runnable and reading default. */
    capabilities?: Partial<AgentCapabilities>;
  } = {},
): Promise<QuietServer> {
  const db = new ThinnyDatabase(":memory:");
  // Every agent is quiet, none is left to the real adapter: a reading here asks the fixtures of
  // the tests, never the stores of the tools of this Mac.
  const capabilities = { discovery: true, ...options.capabilities };
  const adapters = {
    // Runnable unattended, as the real one will be once its loop lands (Task 8).
    thinny: new QuietAdapter("thinny", capabilities),
    claude: new QuietAdapter("claude", capabilities),
    zcode: new QuietAdapter("zcode", capabilities),
    hermes: new QuietAdapter("hermes", capabilities),
    acp: new QuietAdapter("acp", capabilities),
    // Read without driving it, as the real one: no order, no schedule.
    codex: new QuietAdapter("codex", { ...capabilities, unattended: false }),
  };
  const dirs: string[] = [];
  let orchestrator: ThinnyOrchestrator;
  if (options.skillBaseDir) {
    dirs.push(options.skillBaseDir);
    const { SkillBase } = await import("../../src/skill-base");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters, skillBase: new SkillBase(options.skillBaseDir), buildStamp: null });
  } else {
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters, buildStamp: null });
  }
  await orchestrator.init();
  const jarvis = new JarvisSupervisor(orchestrator, { memory: true });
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
    ...(options.ownAssistant ? {} : { jarvis }),
    ...(options.projectServers ? { projectServers: options.projectServers } : {}),
    computerUseSocket: false,
    tts: ttsFixture.engine,
  });
  const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };
  return {
    db,
    orchestrator,
    adapters,
    jarvis: options.ownAssistant ? handle.jarvis : jarvis,
    baseUrl: handle.baseUrl,
    headers,
    tts: ttsFixture.engine,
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
