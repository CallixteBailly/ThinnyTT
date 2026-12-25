import { afterEach, describe, expect, test } from "bun:test";
import {
  ASSISTANT_KEY_VAR,
  DEFAULT_CAPABILITIES,
  type AgentAvailability,
  type AgentCapabilities,
  type AgentType,
  type ComputerUseActionRequest,
  type ComputerUseActionResult,
  type ComputerUseInkEvent,
  type ComputerUseMode,
  type ServerEvent,
} from "@thinnytt/shared";
import { matchLocalCommand } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import type { ComputerUseService } from "../src/computer-use";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { LocalCommandRunner } from "../src/local-commands-runner";
import { ThinnyOrchestrator } from "../src/orchestrator";

class MockAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/bin/${this.agentType}`,
      acpAvailable: false,
      version: "1.0.0-mock",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    const text = `Mock ${this.agentType} completed: ${opts.prompt}`;
    opts.callbacks.onDelta?.(text);
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: true,
        nativeSessionId: opts.nativeSessionId ?? `${this.agentType}-native`,
        outputText: text,
        summary: text,
      }),
    };
  }
}

/** A stand-in for the Computer Use service: records the actions and answers what a test asked for. */
class FakeComputerUse {
  public actions: ComputerUseActionRequest[] = [];
  public pointer: { x: number; y: number } | null = { x: 120, y: 80 };
  public runningBatch = false;
  public cancelCalls = 0;
  public isRunningCalls = 0;
  /** What the next executeAction answers, on top of the plain success. */
  public nextResult: Partial<ComputerUseActionResult> | null = null;
  /** Read by a test at the moment the action runs, to observe what the daemon did before it. */
  public beforeExecute: (() => void) | null = null;

  public async executeAction(req: ComputerUseActionRequest): Promise<ComputerUseActionResult> {
    this.beforeExecute?.();
    this.actions.push(req);
    if (this.nextResult) {
      const result = { ok: true, action: req.action, durationMs: 1, ...this.nextResult } as ComputerUseActionResult;
      this.nextResult = null;
      return result;
    }
    return { ok: true, action: req.action, data: { ok: true }, durationMs: 1 };
  }

  public cancelRun(): boolean {
    this.cancelCalls += 1;
    return this.runningBatch;
  }

  public isRunning(): boolean {
    this.isRunningCalls += 1;
    return this.runningBatch;
  }

  public async pointerLocation(): Promise<{ x: number; y: number } | null> {
    return this.pointer;
  }

  public onStep(): () => void {
    return () => undefined;
  }
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

// A fake wires the stand-in service; null leaves the orchestrator its real one, which reads
// `computerUseEnabled` in the settings.
async function start(fake: FakeComputerUse | null) {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ assistantProvider: "auto", language: "fr" });
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
    ...(fake ? { computerUse: fake as unknown as ComputerUseService } : {}),
  });
  await orchestrator.init();
  const assistant = new AssistantSupervisor(orchestrator);
  const speakEvents: Array<{ speakId: string; speechText: string }> = [];
  orchestrator.onEvent((ev: ServerEvent) => {
    if (ev.type === "assistant.speak") {
      speakEvents.push({ speakId: ev.payload.speakId, speechText: ev.payload.speechText });
    }
  });
  return { db, assistant, speakEvents };
}

const KEY_VARS = [
  "THINNY_LLM_API_KEY",
  "ZAI_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "THINNY_LLM_BASE_URL",
  "THINNY_ROUTE_LLM_FALLBACK",
  ASSISTANT_KEY_VAR,
] as const;
const SAVED = "fake-saved-key-for-tests";

// Invented keys: these tests go as far as the request, which never leaves.
async function withoutKeyVariables<T>(run: () => Promise<T>): Promise<T> {
  const backup = KEY_VARS.map((name) => [name, process.env[name]] as const);
  for (const name of KEY_VARS) delete process.env[name];
  try {
    return await run();
  } finally {
    for (const [name, value] of backup) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

const MODEL_REPLY = "La reponse du modele.";

// Stands in for the model: counts the calls and answers one fixed sentence.
function modelServer(): { calls: string[]; restore: () => void } {
  const real = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ choices: [{ message: { content: MODEL_REPLY } }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = real) };
}

describe("AssistantSupervisor runs the spoken shortcuts", () => {
  test("runs Onglet suivant by voice with no model call and says nothing aloud", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant, speakEvents } = await start(fake);
      const model = modelServer();
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const reply = await assistant.handleMessage({ text: "Onglet suivant.", source: "voice" });
        expect(fake.actions).toEqual([{ action: "key", combo: "ctrl+tab" }]);
        expect(reply.replyText).toBe("Onglet suivant.");
        expect(model.calls).toEqual([]);
        expect(speakEvents).toEqual([]);
        expect(reply.actions).toEqual([{ tool: "local_command", ok: true, summary: "Onglet suivant." }]);
      } finally {
        model.restore();
      }
    });
  });

  test("leaves Onglet suivant typed to the model", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant } = await start(fake);
      const model = modelServer();
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const reply = await assistant.handleMessage({ text: "Onglet suivant.", source: "text" });
        expect(model.calls.length).toBe(1);
        expect(reply.replyText).toBe(MODEL_REPLY);
        expect(fake.actions).toEqual([]);
      } finally {
        model.restore();
      }
    });
  });

  test("leaves the shortcuts to the model when voiceLocalCommands is off", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { db, assistant } = await start(fake);
      db.updateSettings({ voiceLocalCommands: false });
      const model = modelServer();
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const reply = await assistant.handleMessage({ text: "Onglet suivant.", source: "voice" });
        expect(model.calls.length).toBe(1);
        expect(reply.replyText).toBe(MODEL_REPLY);
        expect(fake.actions).toEqual([]);
      } finally {
        model.restore();
      }
    });
  });

  test("opens the app the order names", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant } = await start(fake);
      const model = modelServer();
      try {
        const reply = await assistant.handleMessage({ text: "Ouvre Chrome", source: "voice" });
        expect(fake.actions).toEqual([{ action: "open_app", app: "Chrome" }]);
        expect(reply.replyText).toContain("Chrome");
        expect(model.calls).toEqual([]);
      } finally {
        model.restore();
      }
    });
  });

  test("clicks where the pointer is", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant } = await start(fake);
      const model = modelServer();
      try {
        const reply = await assistant.handleMessage({ text: "Clique", source: "voice" });
        expect(fake.actions).toEqual([{ action: "click", x: 120, y: 80 }]);
        expect(reply.actions[0]?.tool).toBe("local_command");
        expect(model.calls).toEqual([]);
      } finally {
        model.restore();
      }
    });
  });

  test("says the reason in the thread, and a plain sentence aloud, when the action fails", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant, speakEvents } = await start(fake);
      fake.nextResult = { ok: false, error: "Native helper thinny-cua not found" };
      const reply = await assistant.handleMessage({ text: "Onglet suivant.", source: "voice" });
      expect(fake.actions.length).toBe(1);
      expect(reply.replyText).toContain("thinny-cua not found");
      expect(reply.speechText).toBe("Je n'ai pas pu.");
      expect(speakEvents.map((ev) => ev.speechText)).toEqual(["Je n'ai pas pu."]);
      expect(reply.actions[0]?.ok).toBe(false);
      expect(reply.actions[0]?.tool).toBe("local_command");
    });
  });

  test("says nothing aloud for a failure read on a quiet channel", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant, speakEvents } = await start(fake);
      fake.nextResult = { ok: false, error: "Native helper thinny-cua not found" };
      const reply = await assistant.handleMessage({ text: "Onglet suivant.", source: "voice", quiet: true });
      expect(reply.replyText).toContain("thinny-cua not found");
      expect(speakEvents).toEqual([]);
      expect(reply.actions[0]?.ok).toBe(false);
    });
  });

  test("shows thinking on the Slime while the shortcut runs, and puts the state back when it hands over", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant } = await start(fake);
      const moods: string[] = [];
      orchestrator!.onEvent((ev: ServerEvent) => {
        if (ev.type === "slime.state") moods.push(ev.payload.mood);
      });
      let moodAtAction: string | null = null;
      fake.beforeExecute = () => {
        moodAtAction = moods[moods.length - 1] ?? null;
      };

      await assistant.handleMessage({ text: "Onglet suivant.", source: "voice" });
      expect(moodAtAction === "thinking").toBe(true);
      expect(moods[moods.length - 1]).toBe("idle");

      // A stop with no batch goes on to the model: the thinking set for the shortcut is put back
      // where it was, before the main path sets its own.
      moods.length = 0;
      await assistant.handleMessage({ text: "Stoppe", source: "voice" });
      expect(moods[0]).toBe("thinking");
      expect(moods[1]).toBe("idle");
      expect(moods[moods.length - 1]).toBe("idle");
    });
  });

  test("does not leave the Slime in thinking when the shortcut throws, and the error goes through", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant } = await start(fake);
      const moods: string[] = [];
      orchestrator!.onEvent((ev: ServerEvent) => {
        if (ev.type === "slime.state") moods.push(ev.payload.mood);
      });
      fake.executeAction = async () => {
        throw new Error("Helper exploded");
      };
      // The rejection travels to the caller exactly as it does today.
      await expect(assistant.handleMessage({ text: "Onglet suivant.", source: "voice" })).rejects.toThrow(
        "Helper exploded",
      );
      // The hook of the shortcuts sits outside the try of handleMessage: nothing else would put
      // the state back, so the run itself must.
      expect(moods[moods.length - 1]).not.toBe("thinking");
    });
  });

  test("answers the exact refusal when a rule forbids the action, and runs nothing", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { db, assistant, speakEvents } = await start(fake);
      db.addRule({ text: "Ne jamais toucher au clavier" });
      const reply = await assistant.handleMessage({ text: "Onglet suivant.", source: "voice" });
      expect(reply.replyText).toBe("Cette action est bloquée par tes règles.");
      expect(speakEvents.map((ev) => ev.speechText)).toEqual(["Cette action est bloquée par tes règles."]);
      expect(fake.actions).toEqual([]);
      expect(reply.actions).toEqual([{ tool: "local_command", ok: false, summary: expect.any(String) }]);
    });
  });

  test("runs the action when a rule only asks before acting", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { db, assistant } = await start(fake);
      db.addRule({ text: "Demande avant de toucher au clavier", category: "approval" });
      const reply = await assistant.handleMessage({ text: "Onglet suivant.", source: "voice" });
      expect(fake.actions).toEqual([{ action: "key", combo: "ctrl+tab" }]);
      expect(reply.actions[0]?.ok).toBe(true);
    });
  });

  test("stops the run in progress on Stoppe, and leaves it to the model when none runs", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant } = await start(fake);
      const model = modelServer();
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        fake.runningBatch = true;
        const stopped = await assistant.handleMessage({ text: "Stoppe", source: "voice" });
        expect(fake.isRunningCalls).toBe(1);
        expect(fake.cancelCalls).toBe(1);
        expect(stopped.replyText).toBe("C'est arrêté.");
        expect(fake.actions).toEqual([]);

        fake.runningBatch = false;
        const none = await assistant.handleMessage({ text: "Stoppe", source: "voice" });
        // With no batch, cancelRun is not even asked: the runner asked isRunning first, and the
        // order went on to the model.
        expect(fake.cancelCalls).toBe(1);
        expect(model.calls.length).toBe(1);
        expect(none.replyText).toBe(MODEL_REPLY);
        expect(fake.actions).toEqual([]);
      } finally {
        model.restore();
      }
    });
  });

  test("says plainly that Computer Use is off when the settings disable it", async () => {
    const { assistant, speakEvents, db } = await start(null);
    db.updateSettings({ computerUseEnabled: false });
    const reply = await assistant.handleMessage({ text: "Onglet suivant.", source: "voice" });
    expect(reply.replyText).toBe("Computer Use est désactivé dans les réglages.");
    expect(speakEvents.map((ev) => ev.speechText)).toEqual(["Computer Use est désactivé dans les réglages."]);
    expect(reply.actions[0]?.tool).toBe("local_command");
    expect(reply.actions[0]?.ok).toBe(false);
  });

  test("repeats the last scroll on Encore, within the fifteen seconds only", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant } = await start(fake);
      await assistant.handleMessage({ text: "Descends.", source: "voice" });
      await assistant.handleMessage({ text: "Encore", source: "voice" });
      expect(fake.actions).toEqual([
        { action: "scroll", dy: -8 },
        { action: "scroll", dy: -8 },
      ]);
    });
  });

  test("repeats an upward scroll on Encore", async () => {
    const fake = new FakeComputerUse();
    const { assistant } = await start(fake);
    await assistant.handleMessage({ text: "Monte.", source: "voice" });
    await assistant.handleMessage({ text: "Encore", source: "voice" });
    expect(fake.actions).toEqual([
      { action: "scroll", dy: 8 },
      { action: "scroll", dy: 8 },
    ]);
  });

  test("runs five scrolls for five Descends, with no guard against a repeated call", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { assistant } = await start(fake);
      for (let index = 0; index < 5; index++) {
        await assistant.handleMessage({ text: "Descends.", source: "voice" });
      }
      expect(fake.actions).toEqual(Array.from({ length: 5 }, () => ({ action: "scroll", dy: -8 })));
    });
  });
});

describe("LocalCommandRunner", () => {
  test("repeats the last scroll within fifteen seconds, then goes back to null", async () => {
    let clock = 1_000_000;
    const fake = new FakeComputerUse();
    const runner = new LocalCommandRunner({
      computerUse: fake,
      policy: () => ({ decision: "allow" }),
      now: () => clock,
    });
    await runner.run({ kind: "scroll_down", amount: "default" }, "fr");
    clock += 5_000;
    const encore = await runner.run({ kind: "scroll_more" }, "fr");
    expect(encore).not.toBeNull();
    clock += 16_000;
    expect(await runner.run({ kind: "scroll_more" }, "fr")).toBeNull();
    expect(fake.actions).toEqual([
      { action: "scroll", dy: -8 },
      { action: "scroll", dy: -8 },
    ]);
  });

  test("scrolls by the amount the order names", async () => {
    const fake = new FakeComputerUse();
    const runner = new LocalCommandRunner({ computerUse: fake, policy: () => ({ decision: "allow" }) });
    await runner.run(matchLocalCommand("Descend un peu")!, "fr");
    await runner.run(matchLocalCommand("Descend beaucoup")!, "fr");
    await runner.run(matchLocalCommand("Monte")!, "fr");
    expect(fake.actions).toEqual([
      { action: "scroll", dy: -3 },
      { action: "scroll", dy: -30 },
      { action: "scroll", dy: 8 },
    ]);
  });

  test("runs the table of the phrases, through the real matcher", async () => {
    const fake = new FakeComputerUse();
    const runner = new LocalCommandRunner({ computerUse: fake, policy: () => ({ decision: "allow" }) });
    // One phrase by kind, and the exact request the fake executeAction must receive (D5). The
    // clicks go to the pointer the fake answers, at (120, 80).
    const rows: Array<{ phrase: string; request: ComputerUseActionRequest }> = [
      { phrase: "Descend", request: { action: "scroll", dy: -8 } },
      { phrase: "Monte un peu", request: { action: "scroll", dy: 3 } },
      { phrase: "Tout en haut", request: { action: "key", combo: "home" } },
      { phrase: "Tout en bas", request: { action: "key", combo: "end" } },
      { phrase: "Onglet trois", request: { action: "key", combo: "cmd+3" } },
      { phrase: "Dernier onglet", request: { action: "key", combo: "cmd+9" } },
      { phrase: "Zoom avant", request: { action: "key", combo: "cmd+=" } },
      { phrase: "Zoom arrière", request: { action: "key", combo: "cmd+-" } },
      { phrase: "Zoom normal", request: { action: "key", combo: "cmd+0" } },
      { phrase: "Barre d'adresse", request: { action: "key", combo: "cmd+l" } },
      { phrase: "Cherche dans la page", request: { action: "key", combo: "cmd+f" } },
      { phrase: "Recharge", request: { action: "key", combo: "cmd+r" } },
      { phrase: "Copie", request: { action: "key", combo: "cmd+c" } },
      { phrase: "Colle", request: { action: "key", combo: "cmd+v" } },
      { phrase: "Tout sélectionner", request: { action: "key", combo: "cmd+a" } },
      { phrase: "Enregistre", request: { action: "key", combo: "cmd+s" } },
      { phrase: "Entrée", request: { action: "key", combo: "return" } },
      { phrase: "Échappe", request: { action: "key", combo: "escape" } },
      { phrase: "Flèche haut", request: { action: "key", combo: "up" } },
      { phrase: "Flèche bas", request: { action: "key", combo: "down" } },
      { phrase: "Flèche gauche", request: { action: "key", combo: "left" } },
      { phrase: "Flèche droite", request: { action: "key", combo: "right" } },
      { phrase: "Page suivante", request: { action: "key", combo: "pagedown" } },
      { phrase: "Page précédente", request: { action: "key", combo: "pageup" } },
      { phrase: "Double-clic", request: { action: "click", x: 120, y: 80, clicks: 2 } },
      { phrase: "Clic droit", request: { action: "click", x: 120, y: 80, button: "right" } },
      { phrase: "Ouvre Safari", request: { action: "open_app", app: "Safari" } },
      { phrase: "Switch apps", request: { action: "key", combo: "cmd+tab" } },
      { phrase: "Switch to Firefox", request: { action: "open_app", app: "Firefox" } },
    ];
    for (const row of rows) {
      fake.actions = [];
      const match = matchLocalCommand(row.phrase);
      expect(match).not.toBeNull();
      const outcome = await runner.run(match!, "fr");
      expect(outcome).not.toBeNull();
      expect(outcome!.ok).toBe(true);
      expect(fake.actions).toEqual([row.request]);
    }
  });

  test("fails the clicks when the pointer is nowhere to be read", async () => {
    const fake = new FakeComputerUse();
    fake.pointer = null;
    const runner = new LocalCommandRunner({ computerUse: fake, policy: () => ({ decision: "allow" }) });
    const outcome = await runner.run({ kind: "double_click" }, "fr");
    expect(outcome).not.toBeNull();
    expect(outcome!.ok).toBe(false);
    expect(fake.actions).toEqual([]);
  });

  test("runs the nine shortcuts of the Mac with the combos the helper reads", async () => {
    const fake = new FakeComputerUse();
    const runner = new LocalCommandRunner({ computerUse: fake, policy: () => ({ decision: "allow" }) });
    const rows: Array<{ phrase: string; combo: string }> = [
      { phrase: "Plein écran", combo: "ctrl+cmd+f" },
      { phrase: "Bureau suivant", combo: "ctrl+right" },
      { phrase: "Bureau précédent", combo: "ctrl+left" },
      { phrase: "Mission control", combo: "ctrl+up" },
      { phrase: "Affiche le bureau", combo: "f11" },
      { phrase: "Fenêtre suivante", combo: "cmd+`" },
      { phrase: "Réduis la fenêtre", combo: "cmd+m" },
      { phrase: "Coupe", combo: "cmd+x" },
      { phrase: "Nouvelle fenêtre", combo: "cmd+n" },
    ];
    for (const row of rows) {
      fake.actions = [];
      const match = matchLocalCommand(row.phrase);
      expect(match).not.toBeNull();
      const outcome = await runner.run(match!, "fr");
      expect(outcome).not.toBeNull();
      expect(outcome!.ok).toBe(true);
      expect(fake.actions).toEqual([{ action: "key", combo: row.combo }]);
    }
  });

  test("clears the ink on Efface l'ecran, and says so without touching the helper", async () => {
    const fake = new FakeComputerUse();
    const inks: ComputerUseInkEvent[] = [];
    const runner = new LocalCommandRunner({
      computerUse: fake,
      policy: () => ({ decision: "allow" }),
      onInk: (event) => inks.push(event),
    });
    const outcome = await runner.run(matchLocalCommand("Efface l'écran")!, "fr");
    expect(outcome).not.toBeNull();
    expect(outcome!.ok).toBe(true);
    expect(outcome!.speechText).toBe("L'écran est effacé.");
    expect(inks).toEqual([{ shapes: [], ttlMs: 0, clearAll: true }]);
    expect(fake.actions).toEqual([]);
  });

  test("the three mode shortcuts patch the mode, clear the ink and say the mode", async () => {
    const fake = new FakeComputerUse();
    const inks: ComputerUseInkEvent[] = [];
    const modes: ComputerUseMode[] = [];
    const runner = new LocalCommandRunner({
      computerUse: fake,
      policy: () => ({ decision: "allow" }),
      onInk: (event) => inks.push(event),
      setComputerUseMode: (mode) => modes.push(mode),
    });
    const guide = await runner.run(matchLocalCommand("Mode guide")!, "fr");
    expect(modes).toEqual(["guide"]);
    expect(guide!.speechText).toBe("Mode guide : je montre sans agir.");
    const essai = await runner.run(matchLocalCommand("Mode essai")!, "fr");
    expect(modes).toEqual(["guide", "dry_run"]);
    expect(essai!.speechText).toBe("Mode essai : je montre la cible sans agir.");
    const live = await runner.run(matchLocalCommand("Mode normal")!, "fr");
    expect(modes).toEqual(["guide", "dry_run", "live"]);
    expect(live!.speechText).toBe("Mode normal : j'agis.");
    // Each mode change erased the marks on the screen.
    expect(inks).toEqual([
      { shapes: [], ttlMs: 0, clearAll: true },
      { shapes: [], ttlMs: 0, clearAll: true },
      { shapes: [], ttlMs: 0, clearAll: true },
    ]);
    expect(fake.actions).toEqual([]);
  });

  test("a shortcut that acts is refused in guide with one sentence, and the way out stays open", async () => {
    const fake = new FakeComputerUse();
    const state: { mode: ComputerUseMode } = { mode: "guide" };
    const runner = new LocalCommandRunner({
      computerUse: fake,
      policy: () => ({ decision: "allow" }),
      mode: () => state.mode,
      setComputerUseMode: (mode) => {
        state.mode = mode;
      },
    });
    const refused = await runner.run(matchLocalCommand("Copie")!, "fr");
    expect(refused).not.toBeNull();
    expect(refused!.ok).toBe(false);
    expect(refused!.speechText).toBe("Mode guide : je montre sans agir. Dis mode normal pour agir.");
    expect(fake.actions).toEqual([]);

    const wayOut = await runner.run(matchLocalCommand("Mode normal")!, "fr");
    expect(wayOut!.ok).toBe(true);
    expect(state.mode).toBe("live");

    const copy = await runner.run(matchLocalCommand("Coupe")!, "fr");
    expect(copy!.ok).toBe(true);
    expect(fake.actions).toEqual([{ action: "key", combo: "cmd+x" }]);
  });
});

describe("AssistantSupervisor runs the shortcuts of the Mac", () => {
  test("runs Plein écran by voice as ctrl+cmd+f, and Mode essai patches the settings", async () => {
    await withoutKeyVariables(async () => {
      const fake = new FakeComputerUse();
      const { db, assistant } = await start(fake);
      const model = modelServer();
      try {
        const reply = await assistant.handleMessage({ text: "Plein écran", source: "voice" });
        expect(fake.actions).toEqual([{ action: "key", combo: "ctrl+cmd+f" }]);
        expect(model.calls).toEqual([]);

        const modeReply = await assistant.handleMessage({ text: "Mode essai", source: "voice" });
        expect(db.getSettings().computerUseMode).toBe("dry_run");
        expect(modeReply.speechText).toBe("Mode essai : je montre la cible sans agir.");
        expect(fake.actions).toEqual([{ action: "key", combo: "ctrl+cmd+f" }]);
      } finally {
        model.restore();
      }
    });
  });
});
