import { afterEach, describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR, type AgentAvailability, type AgentType, type JarvisProvider, type ServerEvent } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { JarvisSupervisor, answerNameQuestion, detectLanguage } from "../src/jarvis";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { CLOSING_NOTE } from "../src/task-recap";

class MockAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public calls: Array<{ prompt: string; cwd: string; nativeSessionId: string | null }> = [];
  private readonly handler: (opts: StartTurnOptions, callIndex: number) => Promise<TurnResult>;

  constructor(
    agentType: AgentType,
    handler?: (opts: StartTurnOptions, callIndex: number) => Promise<TurnResult>,
  ) {
    this.agentType = agentType;
    this.handler =
      handler ??
      (async (opts) => {
        const text = `Mock ${agentType} completed: ${opts.prompt}`;
        opts.callbacks.onDelta?.(text);
        return {
          ok: true,
          nativeSessionId: opts.nativeSessionId ?? `${agentType}-native-${this.calls.length}`,
          outputText: text,
          summary: text,
        };
      });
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
    const idx = this.calls.length;
    this.calls.push({
      prompt: opts.prompt,
      cwd: opts.cwd,
      nativeSessionId: opts.nativeSessionId,
    });
    return {
      handle: {
        cancel: async () => undefined,
      },
      resultPromise: this.handler(opts, idx),
    };
  }
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

describe("JarvisSupervisor", () => {
  test("detects French and English accurately", () => {
    expect(detectLanguage("Lance Claude Code sur ThinnyTT pour ajouter les tests", "auto")).toBe("fr");
    expect(detectLanguage("Start Claude on ThinnyTT to fix the login test", "auto")).toBe("en");
    expect(detectLanguage("Hello", "fr")).toBe("fr");
    expect(detectLanguage("Bonjour", "en")).toBe("en");
  });

  test("answers a question about its name with the setting, in both languages, and thinks under that name", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ jarvisProvider: "deterministic", language: "auto" });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
    });
    await orchestrator.init();
    const jarvis = new JarvisSupervisor(orchestrator);
    const thinkingSubtitles: string[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "slime.state" && ev.payload.mood === "thinking") thinkingSubtitles.push(ev.payload.subtitle);
    });

    const byDefault = await jarvis.handleMessage({ text: "Comment tu t'appelles ?", source: "voice", language: "fr" });
    expect(byDefault.replyText).toBe("Je m'appelle Jarvis, l'assistant de ThinnyTT.");
    expect(byDefault.speechText).toBe(byDefault.replyText);
    expect(byDefault.actions).toEqual([]);

    // The stored name is cleaned wherever it comes from.
    db.updateSettings({ assistantName: "  R2;D2  " });
    expect(db.getSettings().assistantName).toBe("R2 D2");

    const renamed = await jarvis.handleMessage({ text: "what is your name?", source: "text", language: "en" });
    expect(renamed.replyText).toBe("I am R2 D2, the ThinnyTT assistant.");
    expect(thinkingSubtitles).toEqual(["Jarvis reflechit...", "R2 D2 thinking..."]);
  });

  test("leaves a text that only looks like a question about the name to the other routes", () => {
    expect(answerNameQuestion("quel est le nom du projet ThinnyTT", "fr", "Jarvis")).toBeNull();
    expect(answerNameQuestion("renomme Jarvis dans les reglages", "fr", "Jarvis")).toBeNull();
    expect(answerNameQuestion("What is the status?", "en", "Jarvis")).toBeNull();
    expect(answerNameQuestion("Quel est ton nom ?", "fr", "Zoé")).toBe("Je m'appelle Zoé, l'assistant de ThinnyTT.");
    expect(answerNameQuestion("tu t'appelles comment", "fr", "Zoé")).toBe("Je m'appelle Zoé, l'assistant de ThinnyTT.");
    expect(answerNameQuestion("Who are you?", "en", "Zoé")).toBe("I am Zoé, the ThinnyTT assistant.");
  });

  test("handles FR and EN voice commands with dual text+speech output and jarvis.speak events", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ jarvisProvider: "deterministic", language: "auto" });

    const claudeMock = new MockAdapter("claude");
    const hermesMock = new MockAdapter("hermes");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock, hermes: hermesMock },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });

    const jarvis = new JarvisSupervisor(orchestrator);
    const speakEvents: Array<{ speakId: string; messageId: string; speechText: string; language: string }> = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "jarvis.speak") {
        speakEvents.push({
          speakId: ev.payload.speakId,
          messageId: ev.payload.messageId,
          speechText: ev.payload.speechText,
          language: ev.payload.language,
        });
      }
    });

    // FR launch command
    const frReply = await jarvis.handleMessage({
      text: "Lance Claude Code sur ThinnyTT pour ajouter les tests unitaires",
      source: "voice",
      language: "fr",
    });
    expect(frReply.language).toBe("fr");
    expect(frReply.replyText.toLowerCase()).toContain("claude");
    expect(frReply.speechText.length).toBeGreaterThan(5);
    expect(frReply.actions[0]?.ok).toBe(true);
    expect(typeof frReply.speakId).toBe("string");
    expect(frReply.speakId.length).toBeGreaterThan(0);
    expect(frReply.speakId).not.toBe(frReply.message.id);
    expect(speakEvents.length).toBe(1);
    expect(speakEvents[0]!.language).toBe("fr");
    expect(speakEvents[0]!.speakId).toBe(frReply.speakId);
    expect(speakEvents[0]!.messageId).toBe(frReply.message.id);

    // Allow mock turn to settle
    await Bun.sleep(20);
    expect(claudeMock.calls.length).toBe(1);
    expect(claudeMock.calls[0]!.prompt).toContain("tests unitaires");

    // EN status command
    const enStatus = await jarvis.handleMessage({
      text: "What is running right now?",
      source: "voice",
      language: "en",
    });
    expect(enStatus.language).toBe("en");
    expect(enStatus.replyText).toContain("open session");
    expect(enStatus.speechText).toContain("open");

    // Approval command via Jarvis
    const session = orchestrator.listSessions()[0]!;
    const { approval, decisionPromise } = orchestrator.createApproval({
      sessionId: session.id,
      agentType: "claude",
      toolName: "bash",
      description: "Run test suite",
    });
    expect(approval.status).toBe("pending");

    const approveReply = await jarvis.handleMessage({
      text: "Valide",
      source: "voice",
      language: "fr",
    });
    expect(approveReply.actions[0]?.ok).toBe(true);
    expect(await decisionPromise).toBe("allow");

    // Close and archive via Jarvis
    const closeReply = await jarvis.handleMessage({
      text: `Close session ${session.title}`,
      source: "text",
      language: "en",
    });
    expect(closeReply.actions[0]?.ok).toBe(true);
    expect(orchestrator.db.getSession(session.id)?.closedAt).not.toBeNull();

    const archiveReply = await jarvis.handleMessage({
      text: `Archive la session ${session.title}`,
      source: "text",
      language: "fr",
    });
    expect(archiveReply.actions[0]?.ok).toBe(true);
    expect(orchestrator.db.getSession(session.id)?.status).toBe("archived");
  });

  test("executes multi-step autonomous mission with retry and succeeds after transient failure", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({
      jarvisProvider: "deterministic",
      jarvisAutonomousEnabled: true,
      jarvisMaxRetries: 2,
      language: "en",
    });

    let claudeAttempts = 0;
    const claudeMock = new MockAdapter("claude", async (opts) => {
      claudeAttempts += 1;
      if (claudeAttempts === 1) {
        return {
          ok: false,
          nativeSessionId: "c-retry-1",
          outputText: "",
          summary: "Transient lint failure",
          error: "Transient lint failure",
        };
      }
      return {
        ok: true,
        nativeSessionId: "c-retry-1",
        outputText: `Fixed on attempt ${claudeAttempts}: ${opts.prompt}`,
        summary: "Tests green",
      };
    });
    const hermesMock = new MockAdapter("hermes");

    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock, hermes: hermesMock },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "Backend", path: "/tmp/backend", defaultAgent: "claude" });

    const jarvis = new JarvisSupervisor(orchestrator);
    const speakEvents: string[] = [];
    orchestrator.onEvent((ev) => {
      if (ev.type === "jarvis.speak") {
        speakEvents.push(ev.payload.speechText);
      }
    });

    const reply = await jarvis.handleMessage({
      text: "Autonomous mission: run claude tests on Backend then ask hermes to summarize Backend changes",
      source: "text",
      language: "en",
    });
    expect(reply.missionId).not.toBeNull();

    const missionDone = await jarvis.waitForMission(reply.missionId!)!;
    expect(missionDone.status).toBe("completed");
    expect(missionDone.steps.length).toBe(2);
    expect(missionDone.steps[0]!.attempts).toBe(2);
    expect(missionDone.steps[0]!.status).toBe("completed");
    expect(missionDone.steps[1]!.agentType).toBe("hermes");
    expect(missionDone.steps[1]!.status).toBe("completed");
    expect(speakEvents.some((s) => s.toLowerCase().includes("completed"))).toBe(true);

    // Every step order the loop sent, the retry of the first step included, closes with the recap
    // note, carried once.
    expect(claudeMock.calls.length).toBe(2); // the failed attempt and its retry
    expect(hermesMock.calls.length).toBe(1);
    const stepOrders = [...claudeMock.calls, ...hermesMock.calls].map((call) => call.prompt);
    for (const order of stepOrders) {
      expect(order.endsWith(CLOSING_NOTE)).toBe(true);
      expect(order.split(CLOSING_NOTE).length - 1).toBe(1);
    }
  });

  test("escalates autonomous mission to waiting_human when retries are exhausted", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({
      jarvisProvider: "deterministic",
      jarvisAutonomousEnabled: true,
      jarvisMaxRetries: 1,
      language: "fr",
    });

    const failingClaude = new MockAdapter("claude", async () => ({
      ok: false,
      nativeSessionId: "c-fail",
      outputText: "",
      summary: "Fatal compile error",
      error: "Fatal compile error",
    }));

    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: failingClaude },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "WebApp", path: "/tmp/webapp", defaultAgent: "claude" });

    const jarvis = new JarvisSupervisor(orchestrator);
    const reply = await jarvis.handleMessage({
      text: "Mission autonome : corriger la compilation de WebApp",
      source: "voice",
      language: "fr",
    });
    expect(reply.missionId).not.toBeNull();

    const missionDone = await jarvis.waitForMission(reply.missionId!)!;
    expect(missionDone.status).toBe("waiting_human");
    expect(missionDone.steps[0]!.status).toBe("failed");
    expect(missionDone.steps[0]!.attempts).toBe(2); // initial + 1 retry
    expect(missionDone.summary).toContain("Intervention requise");
  });

  test("emits exactly one jarvis.speak event per handleMessage with matching unique speakId and includes speakId on autonomous mission narrations", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({
      jarvisProvider: "deterministic",
      jarvisAutonomousEnabled: true,
      jarvisMaxRetries: 0,
      language: "en",
      ttsEnabled: true,
      autoSpeakReplies: true,
    });

    const claudeMock = new MockAdapter("claude");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt-speak", defaultAgent: "claude" });

    const jarvis = new JarvisSupervisor(orchestrator);
    const speakEvents: Array<{ speakId: string; messageId: string; speechText: string }> = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "jarvis.speak") {
        speakEvents.push({
          speakId: ev.payload.speakId,
          messageId: ev.payload.messageId,
          speechText: ev.payload.speechText,
        });
      }
    });

    const first = await jarvis.handleMessage({
      text: "Status",
      source: "voice",
      language: "en",
    });
    expect(first.speakId.length).toBeGreaterThan(0);
    expect(first.speakId).not.toBe(first.message.id);
    expect(speakEvents.length).toBe(1);
    expect(speakEvents[0]!.speakId).toBe(first.speakId);
    expect(speakEvents[0]!.messageId).toBe(first.message.id);

    const second = await jarvis.handleMessage({
      text: "Autonomous mission: run claude tests on ThinnyTT",
      source: "text",
      language: "en",
    });
    expect(second.speakId.length).toBeGreaterThan(0);
    expect(second.speakId).not.toBe(first.speakId);
    // Exactly one speak event for the start reply (plus completion narration once mission ends)
    expect(speakEvents[1]!.speakId).toBe(second.speakId);

    const done = await jarvis.waitForMission(second.missionId!)!;
    expect(done.status).toBe("completed");
    // Total: 1 for status, 1 for mission start, 1 for mission completion
    expect(speakEvents.length).toBe(3);
    const uniqueSpeakIds = new Set(speakEvents.map((e) => e.speakId));
    expect(uniqueSpeakIds.size).toBe(3);
    for (const ev of speakEvents) {
      expect(ev.speakId.length).toBeGreaterThan(0);
      expect(ev.speakId).not.toBe(ev.messageId);
    }
  });

  test("does not take its own spoken reply for an order when the microphone sends it back", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ jarvisProvider: "deterministic", language: "fr", ttsEnabled: true, autoSpeakReplies: true });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "runtime", path: "/tmp/thinny-runtime", defaultAgent: "claude" });

    const jarvis = new JarvisSupervisor(orchestrator);
    const spoken: string[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "jarvis.speak") spoken.push(ev.payload.speechText);
    });

    // What happened on 2026-12-04 at 21:48: an order nobody recognises. It is now proposed as a
    // mission, and Jarvis asks: nothing runs before a yes.
    const first = await jarvis.handleMessage({ text: "Dis-moi quel projet ou quel agent lancé", source: "voice" });
    expect(first.speechText).toBe(
      "Je peux lancer une mission pour : Dis-moi quel projet ou quel agent lancé. Dis « oui » pour confirmer.",
    );
    expect(first.missionId).toBeNull();
    expect(db.listMissions()).toEqual([]);
    const sessionsBefore = db.listSessions().length;
    const spokenBefore = spoken.length;

    // The speakers send the question back: nothing is launched and nothing is answered aloud.
    const echo = await jarvis.handleMessage({
      text: "Je peux lancer une mission pour : dis-moi quel projet ou quel agent lancé, dis oui pour confirmer",
      source: "voice",
    });
    expect(db.listSessions().length).toBe(sessionsBefore);
    expect(spoken.length).toBe(spokenBefore);
    expect(echo.speechText).toBe("");
    expect(echo.missionId).toBeNull();
    // The thread says what was heard and why nothing happened.
    expect(db.listJarvisMessages().some((message) => message.role === "jarvis" && message.text.includes("micro"))).toBe(true);

    // Typed on purpose, the same words are a message like any other.
    const typed = await jarvis.handleMessage({
      text: "Je peux lancer une mission pour : dis-moi quel projet ou quel agent lancé, dis oui pour confirmer",
      source: "text",
    });
    expect(typed.speechText).not.toBe("");

    // The echo took nothing away: the yes of the user still starts what was proposed last.
    const yes = await jarvis.handleMessage({ text: "oui", source: "voice" });
    expect(yes.speechText).toContain("Mission lancee en 1 etape");
    expect((await jarvis.waitForMission(yes.missionId!))!.status).toBe("completed");
  });
});

describe("JarvisSupervisor and the key of its model", () => {
  const KEY_VARS = [
    "JARVIS_LLM_API_KEY",
    "ZAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "JARVIS_LLM_BASE_URL",
    ASSISTANT_KEY_VAR,
  ] as const;
  // Invented keys: these tests go as far as the request, which never leaves.
  const SAVED = "fake-saved-key-for-tests";
  const ZAI = "fake-zai-key-for-tests";
  const ZAI_CODING = "https://api.z.ai/api/coding/paas/v4/chat/completions";
  const OPENAI = "fake-openai-key-for-tests";

  // The keys of the machine running the tests must not decide what these tests see.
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

  async function start(provider: JarvisProvider, baseUrl = "") {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({
      jarvisProvider: provider,
      language: "fr",
      jarvisModel: "glm-5.3-flash",
      jarvisBaseUrl: baseUrl,
    });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
    });
    await orchestrator.init();
    return { db, jarvis: new JarvisSupervisor(orchestrator) };
  }

  type ModelCall = { url: string; authorization: string | null; model: string };

  // Stands in for the model: records the request and answers, or refuses with a status.
  function modelServer(content: string | null, status = 200): { calls: ModelCall[]; restore: () => void } {
    const real = globalThis.fetch;
    const calls: ModelCall[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      calls.push({
        url: String(input),
        authorization: new Headers(init?.headers).get("authorization"),
        model: body.model,
      });
      return content === null
        ? new Response("refused", { status })
        : new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
            status,
            headers: { "content-type": "application/json" },
          });
    }) as typeof fetch;
    return { calls, restore: () => void (globalThis.fetch = real) };
  }

  test("a key saved in the app goes to Z.ai, and the model answers", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer("Ça va bien, et toi ?");
      try {
        // The daemon puts the key saved in the settings there at start.
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { jarvis } = await start("auto");
        const reply = await jarvis.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Ça va bien, et toi ?");
        expect(model.calls.length).toBe(1);
        expect(model.calls[0]!.url).toBe(ZAI_CODING);
        expect(model.calls[0]!.authorization).toBe(`Bearer ${SAVED}`);
        expect(model.calls[0]!.model).toBe("glm-5.3-flash");
      } finally {
        model.restore();
      }
    });
  });

  test("a Z.ai key given by a variable goes to Z.ai too, not to OpenAI", async () => {
    await withoutKeyVariables(async () => {
      process.env.ZAI_API_KEY = ZAI;
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const model = modelServer("Bien.");
      try {
        const { jarvis } = await start("auto");
        await jarvis.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(model.calls.length).toBe(1);
        expect(model.calls[0]!.url).toBe(ZAI_CODING);
        expect(model.calls[0]!.authorization).toBe(`Bearer ${ZAI}`);
      } finally {
        model.restore();
      }
    });
  });

  test("an URL in the settings still decides the provider", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer("Hello.");
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { jarvis } = await start("auto", "https://openrouter.ai/api/v1");
        await jarvis.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(model.calls[0]!.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      } finally {
        model.restore();
      }
    });
  });

  test("without any key, says that there is no model instead of reciting the commands", async () => {
    await withoutKeyVariables(async () => {
      const { jarvis } = await start("auto");
      // What he asked on 2026-12-04 at 22:15, and got the menu of commands.
      const reply = await jarvis.handleMessage({ text: "Comment ça va", source: "voice", language: "fr" });
      expect(reply.speechText).toBe(
        "Je n'ai pas de modèle pour discuter. Ajoute une clé API dans les réglages.",
      );
      expect(reply.replyText).toContain("aucun modèle n'est configuré");
      expect(reply.replyText).toContain("Ajoute une clé API dans les réglages");
      expect(reply.replyText).toContain('"Statut"');
      expect(reply.actions).toEqual([]);
      expect(reply.missionId).toBeNull();
    });
  });

  test("when the model does not answer, says so with the reason", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer(null, 401);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { jarvis } = await start("auto");
        const reply = await jarvis.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(reply.speechText).toBe(
          "Le modèle n'a pas répondu. Vérifie ta clé API dans les réglages.",
        );
        expect(reply.replyText).toContain("n'a pas répondu");
        expect(reply.replyText).toContain("401");
        // The reason never carries the key.
        expect(reply.replyText).not.toContain(SAVED);
      } finally {
        model.restore();
      }
    });
  });

  test("an OpenAI variable does not take the saved key elsewhere", async () => {
    await withoutKeyVariables(async () => {
      // The key and its provider come from the same place: Z.ai for the saved key.
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      process.env.OPENAI_API_KEY = OPENAI;
      const model = modelServer("Bien.");
      try {
        const { jarvis } = await start("auto");
        await jarvis.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(model.calls.length).toBe(1);
        expect(model.calls[0]!.url).toBe(ZAI_CODING);
        expect(model.calls[0]!.authorization).toBe(`Bearer ${SAVED}`);
      } finally {
        model.restore();
      }
    });
  });

  test("with the command router chosen on purpose, its menu stays", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const { jarvis } = await start("deterministic");
      const reply = await jarvis.handleMessage({ text: "Comment ça va", source: "voice", language: "fr" });
      expect(reply.speechText).toBe("Je suis pret. Dis-moi quel projet ou quel agent lancer.");
    });
  });

  test("says what to do from the reason: a limit of requests is not a key to check", async () => {
    await withoutKeyVariables(async () => {
      // Read on 2026-12-13: the plan was saturated for a moment, and the assistant blamed the key.
      const model = modelServer(null, 429);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { jarvis } = await start("auto");
        const reply = await jarvis.handleMessage({ text: "Comment ça va ?", source: "voice", language: "fr" });
        expect(reply.replyText).toContain("429");
        expect(reply.replyText).not.toContain("clé API");
        expect(reply.speechText).toBe(
          "Le modèle n'a pas répondu. Le fournisseur limite les requêtes pour le moment : réessaie dans un instant.",
        );
      } finally {
        model.restore();
      }
    });
  });

  test("a provider that is down is said so, in English too", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer(null, 503);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { jarvis } = await start("auto");
        const reply = await jarvis.handleMessage({ text: "How are you?", source: "voice", language: "en" });
        expect(reply.replyText).toContain("503");
        expect(reply.speechText).toBe("The model did not answer. The provider does not answer for now: try again in a moment.");
      } finally {
        model.restore();
      }
    });
  });

  test("when the model fails, a sentence never becomes a mission", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer(null, 429);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { db, jarvis } = await start("auto");
        await orchestrator!.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });
        // Seen on 2026-12-13 on a copy of the base: the model refused once, and this sentence
        // started a mission on Claude Code.
        const reply = await jarvis.handleMessage({
          text: "Retiens que je préfère les réponses courtes, et que mon projet principal s'appelle ThinnyTT",
          source: "text",
          language: "fr",
        });
        expect(reply.missionId).toBeNull();
        expect(reply.actions).toEqual([]);
        expect(db.listMissions()).toEqual([]);
        expect(reply.replyText).toContain("n'a pas répondu");
        expect(reply.replyText).toContain("429");
      } finally {
        model.restore();
      }
    });
  });

  test("with no model to ask, a sentence of five words is proposed as a mission, and runs on a yes", async () => {
    await withoutKeyVariables(async () => {
      const { db, jarvis } = await start("auto");
      await orchestrator!.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });
      const asked = await jarvis.handleMessage({
        text: "Ajoute les tests du planificateur sur ThinnyTT",
        source: "voice",
        language: "fr",
      });
      // Nothing runs before the user agrees.
      expect(asked.replyText).toBe(
        "Je peux lancer une mission pour : Ajoute les tests du planificateur sur ThinnyTT. Dis « oui » pour confirmer.",
      );
      expect(asked.actions).toEqual([{ tool: "propose_mission", ok: true, summary: "Mission proposed, waiting for a yes" }]);
      expect(asked.missionId).toBeNull();
      expect(db.listMissions()).toEqual([]);

      const reply = await jarvis.handleMessage({ text: "oui", source: "voice", language: "fr" });
      expect(reply.actions.map((action) => action.tool)).toEqual(["start_mission"]);
      expect(reply.replyText).toBe(
        "Mission autonome lancee (1 etape) : Ajoute les tests du planificateur sur ThinnyTT",
      );
      const done = await jarvis.waitForMission(reply.missionId!)!;
      expect(done.status).toBe("completed");
    });
  });

  test("a bare no drops the mission that was proposed", async () => {
    await withoutKeyVariables(async () => {
      const { db, jarvis } = await start("auto");
      await orchestrator!.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });
      await jarvis.handleMessage({
        text: "Ajoute les tests du planificateur sur ThinnyTT",
        source: "voice",
        language: "fr",
      });
      const reply = await jarvis.handleMessage({ text: "non", source: "voice", language: "fr" });
      expect(reply.replyText).toBe("D'accord, je n'en fais rien.");
      expect(reply.actions).toEqual([]);
      expect(db.listMissions()).toEqual([]);
    });
  });
});
