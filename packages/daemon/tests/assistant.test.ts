import { afterEach, describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR, DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type AssistantProvider, type AssistantReplyDelta, type ServerEvent } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor, answerNameQuestion, detectLanguage } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { CLOSING_NOTE } from "../src/task-recap";

class MockAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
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

describe("AssistantSupervisor", () => {
  test("detects French and English accurately", () => {
    expect(detectLanguage("Lance Claude Code sur ThinnyTT pour ajouter les tests", "auto")).toBe("fr");
    expect(detectLanguage("Start Claude on ThinnyTT to fix the login test", "auto")).toBe("en");
    expect(detectLanguage("Hello", "fr")).toBe("fr");
    expect(detectLanguage("Bonjour", "en")).toBe("en");
  });

  test("answers a question about its name with the setting, in both languages, and thinks under that name", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ assistantProvider: "deterministic", language: "auto" });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
    });
    await orchestrator.init();
    const assistant = new AssistantSupervisor(orchestrator);
    const thinkingSubtitles: string[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "slime.state" && ev.payload.mood === "thinking") thinkingSubtitles.push(ev.payload.subtitle);
    });

    const byDefault = await assistant.handleMessage({ text: "Comment tu t'appelles ?", source: "voice", language: "fr" });
    expect(byDefault.replyText).toBe("Je m'appelle Thinny, l'assistant de ThinnyTT.");
    expect(byDefault.speechText).toBe(byDefault.replyText);
    expect(byDefault.actions).toEqual([]);

    // The stored name is cleaned wherever it comes from.
    db.updateSettings({ assistantName: "  R2;D2  " });
    expect(db.getSettings().assistantName).toBe("R2 D2");

    const renamed = await assistant.handleMessage({ text: "what is your name?", source: "text", language: "en" });
    expect(renamed.replyText).toBe("I am R2 D2, the ThinnyTT assistant.");
    expect(thinkingSubtitles).toEqual(["Thinny reflechit...", "R2 D2 thinking..."]);
  });

  test("leaves a text that only looks like a question about the name to the other routes", () => {
    expect(answerNameQuestion("quel est le nom du projet ThinnyTT", "fr", "Thinny")).toBeNull();
    expect(answerNameQuestion("renomme Thinny dans les reglages", "fr", "Thinny")).toBeNull();
    expect(answerNameQuestion("What is the status?", "en", "Thinny")).toBeNull();
    expect(answerNameQuestion("Quel est ton nom ?", "fr", "Zoé")).toBe("Je m'appelle Zoé, l'assistant de ThinnyTT.");
    expect(answerNameQuestion("tu t'appelles comment", "fr", "Zoé")).toBe("Je m'appelle Zoé, l'assistant de ThinnyTT.");
    expect(answerNameQuestion("Who are you?", "en", "Zoé")).toBe("I am Zoé, the ThinnyTT assistant.");
  });

  test("handles FR and EN voice commands with dual text+speech output and assistant.speak events", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ assistantProvider: "deterministic", language: "auto" });

    const claudeMock = new MockAdapter("claude");
    const hermesMock = new MockAdapter("hermes");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock, hermes: hermesMock },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });

    const assistant = new AssistantSupervisor(orchestrator);
    const speakEvents: Array<{ speakId: string; messageId: string; speechText: string; language: string }> = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "assistant.speak") {
        speakEvents.push({
          speakId: ev.payload.speakId,
          messageId: ev.payload.messageId,
          speechText: ev.payload.speechText,
          language: ev.payload.language,
        });
      }
    });

    // FR launch command
    const frReply = await assistant.handleMessage({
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
    const enStatus = await assistant.handleMessage({
      text: "What is running right now?",
      source: "voice",
      language: "en",
    });
    expect(enStatus.language).toBe("en");
    expect(enStatus.replyText).toContain("open session");
    expect(enStatus.speechText).toContain("open");

    // Approval command via the assistant
    const session = orchestrator.listSessions()[0]!;
    const { approval, decisionPromise } = orchestrator.createApproval({
      sessionId: session.id,
      agentType: "claude",
      toolName: "bash",
      description: "Run test suite",
    });
    expect(approval.status).toBe("pending");

    const approveReply = await assistant.handleMessage({
      text: "Valide",
      source: "voice",
      language: "fr",
    });
    expect(approveReply.actions[0]?.ok).toBe(true);
    expect(await decisionPromise).toBe("allow");

    // Close and archive via the assistant
    const closeReply = await assistant.handleMessage({
      text: `Close session ${session.title}`,
      source: "text",
      language: "en",
    });
    expect(closeReply.actions[0]?.ok).toBe(true);
    expect(orchestrator.db.getSession(session.id)?.closedAt).not.toBeNull();

    const archiveReply = await assistant.handleMessage({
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
      assistantProvider: "deterministic",
      assistantAutonomousEnabled: true,
      assistantMaxRetries: 2,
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

    const assistant = new AssistantSupervisor(orchestrator);
    const speakEvents: string[] = [];
    orchestrator.onEvent((ev) => {
      if (ev.type === "assistant.speak") {
        speakEvents.push(ev.payload.speechText);
      }
    });

    const reply = await assistant.handleMessage({
      text: "Autonomous mission: run claude tests on Backend then ask hermes to summarize Backend changes",
      source: "text",
      language: "en",
    });
    expect(reply.missionId).not.toBeNull();

    const missionDone = await assistant.waitForMission(reply.missionId!)!;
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
      assistantProvider: "deterministic",
      assistantAutonomousEnabled: true,
      assistantMaxRetries: 1,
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

    const assistant = new AssistantSupervisor(orchestrator);
    const reply = await assistant.handleMessage({
      text: "Mission autonome : corriger la compilation de WebApp",
      source: "voice",
      language: "fr",
    });
    expect(reply.missionId).not.toBeNull();

    const missionDone = await assistant.waitForMission(reply.missionId!)!;
    expect(missionDone.status).toBe("waiting_human");
    expect(missionDone.steps[0]!.status).toBe("failed");
    expect(missionDone.steps[0]!.attempts).toBe(2); // initial + 1 retry
    expect(missionDone.summary).toContain("Intervention requise");
  });

  test("emits exactly one assistant.speak event per handleMessage with matching unique speakId and includes speakId on autonomous mission narrations", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({
      assistantProvider: "deterministic",
      assistantAutonomousEnabled: true,
      assistantMaxRetries: 0,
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

    const assistant = new AssistantSupervisor(orchestrator);
    const speakEvents: Array<{ speakId: string; messageId: string; speechText: string }> = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "assistant.speak") {
        speakEvents.push({
          speakId: ev.payload.speakId,
          messageId: ev.payload.messageId,
          speechText: ev.payload.speechText,
        });
      }
    });

    const first = await assistant.handleMessage({
      text: "Status",
      source: "voice",
      language: "en",
    });
    expect(first.speakId.length).toBeGreaterThan(0);
    expect(first.speakId).not.toBe(first.message.id);
    expect(speakEvents.length).toBe(1);
    expect(speakEvents[0]!.speakId).toBe(first.speakId);
    expect(speakEvents[0]!.messageId).toBe(first.message.id);

    const second = await assistant.handleMessage({
      text: "Autonomous mission: run claude tests on ThinnyTT",
      source: "text",
      language: "en",
    });
    expect(second.speakId.length).toBeGreaterThan(0);
    expect(second.speakId).not.toBe(first.speakId);
    // Exactly one speak event for the start reply (plus completion narration once mission ends)
    expect(speakEvents[1]!.speakId).toBe(second.speakId);

    const done = await assistant.waitForMission(second.missionId!)!;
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
    db.updateSettings({ assistantProvider: "deterministic", language: "fr", ttsEnabled: true, autoSpeakReplies: true, defaultAgent: "claude" });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "runtime", path: "/tmp/thinny-runtime", defaultAgent: "claude" });

    const assistant = new AssistantSupervisor(orchestrator);
    const spoken: string[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "assistant.speak") spoken.push(ev.payload.speechText);
    });

    // What happened on 2026-12-04 at 21:48: an order nobody recognises. It is now proposed as a
    // mission, and the assistant asks: nothing runs before a yes.
    const first = await assistant.handleMessage({ text: "Dis-moi quel projet ou quel agent lancé", source: "voice" });
    expect(first.speechText).toBe(
      "Je peux lancer une mission pour : Dis-moi quel projet ou quel agent lancé. Dis « oui » pour confirmer.",
    );
    expect(first.missionId).toBeNull();
    expect(db.listMissions()).toEqual([]);
    const sessionsBefore = db.listSessions().length;
    const spokenBefore = spoken.length;

    // The speakers send the question back: nothing is launched and nothing is answered aloud.
    const echo = await assistant.handleMessage({
      text: "Je peux lancer une mission pour : dis-moi quel projet ou quel agent lancé, dis oui pour confirmer",
      source: "voice",
    });
    expect(db.listSessions().length).toBe(sessionsBefore);
    expect(spoken.length).toBe(spokenBefore);
    expect(echo.speechText).toBe("");
    expect(echo.missionId).toBeNull();
    // The thread says what was heard and why nothing happened.
    expect(db.listAssistantMessages().some((message) => message.role === "assistant" && message.text.includes("micro"))).toBe(true);

    // Typed on purpose, the same words are a message like any other.
    const typed = await assistant.handleMessage({
      text: "Je peux lancer une mission pour : dis-moi quel projet ou quel agent lancé, dis oui pour confirmer",
      source: "text",
    });
    expect(typed.speechText).not.toBe("");

    // The echo took nothing away: the yes of the user still starts what was proposed last.
    const yes = await assistant.handleMessage({ text: "oui", source: "voice" });
    expect(yes.speechText).toContain("Mission lancee en 1 etape");
    expect((await assistant.waitForMission(yes.missionId!))!.status).toBe("completed");
  });
});

describe("AssistantSupervisor and the key of its model", () => {
  const KEY_VARS = [
    "THINNY_LLM_API_KEY",
    "ZAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "THINNY_LLM_BASE_URL",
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

  async function start(provider: AssistantProvider, baseUrl = "") {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({
      assistantProvider: provider,
      language: "fr",
      assistantModel: "glm-5.3-flash",
      assistantBaseUrl: baseUrl,
      // These tests stand on the old default: the missions and the sessions they start name claude.
      defaultAgent: "claude",
    });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
    });
    await orchestrator.init();
    return { db, assistant: new AssistantSupervisor(orchestrator) };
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
        const { assistant } = await start("auto");
        const reply = await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Ça va bien, et toi ?");
        expect(model.calls.length).toBe(1);
        expect(model.calls[0]!.url).toBe(ZAI_CODING);
        expect(model.calls[0]!.authorization).toBe(`Bearer ${SAVED}`);
        // "Comment ça va ?" is small talk: it takes the light model the provider lends.
        expect(model.calls[0]!.model).toBe("glm-4.5-air");
      } finally {
        model.restore();
      }
    });
  });

  test("a long reply of the model is read to its end: whole, without emoji nor addresses", async () => {
    await withoutKeyVariables(async () => {
      // Longer than the 220 characters that cut every story before 2026-12-16.
      const evenings = Array.from(
        { length: 6 },
        (_, index) =>
          `Le soir venu, le lampadaire numéro ${index + 1} s'alluma seul au bord de la lande, et personne ne sut jamais pourquoi.`,
      );
      const story = `Avec plaisir ! 😊\n\n**Le lampadaire**\n\n${evenings.join("\n\n")}\n\nLa suite est [là](https://example.com/suite). ✨`;
      const model = modelServer(story);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { db, assistant } = await start("auto");
        db.updateSettings({ ttsEnabled: true, autoSpeakReplies: true });
        const spoken: string[] = [];
        orchestrator!.onEvent((event: ServerEvent) => {
          if (event.type === "assistant.speak") spoken.push(event.payload.speechText);
        });

        const reply = await assistant.handleMessage({ text: "Raconte-moi une histoire", source: "voice", language: "fr" });
        const expected = `Avec plaisir ! Le lampadaire ${evenings.join(" ")} La suite est là.`;
        expect(reply.replyText).toBe(story);
        expect(reply.speechText.length).toBeGreaterThan(600);
        expect(reply.speechText).toBe(expected);
        // The same whole text goes to the speakers, and is kept with the message: a replay reads it all.
        expect(spoken).toEqual([expected]);
        const kept = db.listAssistantMessages().filter((message) => message.role === "assistant");
        expect(kept[kept.length - 1]!.speechText).toBe(expected);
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
        const { assistant } = await start("auto");
        await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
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
        const { assistant } = await start("auto", "https://openrouter.ai/api/v1");
        await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(model.calls[0]!.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      } finally {
        model.restore();
      }
    });
  });

  test("without any key, says that there is no model instead of reciting the commands", async () => {
    await withoutKeyVariables(async () => {
      const { assistant } = await start("auto");
      // What he asked on 2026-12-04 at 22:15, and got the menu of commands.
      const reply = await assistant.handleMessage({ text: "Comment ça va", source: "voice", language: "fr" });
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
        const { assistant } = await start("auto");
        const reply = await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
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
        const { assistant } = await start("auto");
        await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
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
      const { assistant } = await start("deterministic");
      const reply = await assistant.handleMessage({ text: "Comment ça va", source: "voice", language: "fr" });
      expect(reply.speechText).toBe("Je suis pret. Dis-moi quel projet ou quel agent lancer.");
    });
  });

  test("says what to do from the reason: a limit of requests is not a key to check", async () => {
    await withoutKeyVariables(async () => {
      // Read on 2026-12-13: the plan was saturated for a moment, and the assistant blamed the key.
      const model = modelServer(null, 429);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start("auto");
        const reply = await assistant.handleMessage({ text: "Comment ça va ?", source: "voice", language: "fr" });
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
        const { assistant } = await start("auto");
        const reply = await assistant.handleMessage({ text: "How are you?", source: "voice", language: "en" });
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
        const { db, assistant } = await start("auto");
        await orchestrator!.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });
        // Seen on 2026-12-13 on a copy of the base: the model refused once, and this sentence
        // started a mission on Claude Code.
        const reply = await assistant.handleMessage({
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
      const { db, assistant } = await start("auto");
      await orchestrator!.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });
      const asked = await assistant.handleMessage({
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

      const reply = await assistant.handleMessage({ text: "oui", source: "voice", language: "fr" });
      expect(reply.actions.map((action) => action.tool)).toEqual(["start_mission"]);
      expect(reply.replyText).toBe(
        "Mission autonome lancee (1 etape) : Ajoute les tests du planificateur sur ThinnyTT",
      );
      const done = await assistant.waitForMission(reply.missionId!)!;
      expect(done.status).toBe("completed");
    });
  });

  test("a bare no drops the mission that was proposed", async () => {
    await withoutKeyVariables(async () => {
      const { db, assistant } = await start("auto");
      await orchestrator!.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });
      await assistant.handleMessage({
        text: "Ajoute les tests du planificateur sur ThinnyTT",
        source: "voice",
        language: "fr",
      });
      const reply = await assistant.handleMessage({ text: "non", source: "voice", language: "fr" });
      expect(reply.replyText).toBe("D'accord, je n'en fais rien.");
      expect(reply.actions).toEqual([]);
      expect(db.listMissions()).toEqual([]);
    });
  });
});

describe("AssistantSupervisor and the two lanes of its model", () => {
  const KEY_VARS = [
    "THINNY_LLM_API_KEY",
    "ZAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "THINNY_LLM_BASE_URL",
    "THINNY_FAST_MODEL",
    "THINNY_DEEP_MODEL",
    "THINNY_ROUTE_LLM_FALLBACK",
    ASSISTANT_KEY_VAR,
  ] as const;
  const SAVED = "fake-saved-key-for-tests";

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

  async function start(provider: AssistantProvider = "auto") {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ assistantProvider: provider, language: "fr", assistantModel: "glm-5.3-flash", defaultAgent: "claude" });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
    });
    await orchestrator.init();
    return { db, assistant: new AssistantSupervisor(orchestrator) };
  }

  type ModelCall = { url: string; model: string };

  // Stands in for the model: records the request and answers plain JSON, as before the streams.
  function modelServer(content: string): { calls: ModelCall[]; restore: () => void } {
    const real = globalThis.fetch;
    const calls: ModelCall[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      calls.push({ url: String(input), model: body.model });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    return { calls, restore: () => void (globalThis.fetch = real) };
  }

  // The same stand-in, answering as a provider that streams: one response per request, each as
  // its events, served in order.
  function streamServer(responses: readonly (readonly string[])[]): { calls: ModelCall[]; restore: () => void } {
    const real = globalThis.fetch;
    const calls: ModelCall[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string; stream?: boolean };
      calls.push({ url: String(input), model: body.model });
      expect(body.stream).toBe(true);
      const events = responses[Math.min(calls.length - 1, responses.length - 1)]!;
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const event of events) controller.enqueue(encoder.encode(event));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    return { calls, restore: () => void (globalThis.fetch = real) };
  }

  test("a simple question takes the light model, a reasoning order the deep one", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const model = modelServer("Réponse.");
      try {
        const { assistant } = await start();
        await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        await assistant.handleMessage({
          text: "Analyse l'architecture du démon et propose une refonte",
          source: "text",
          language: "fr",
        });
        // The light lane comes from the defaults of the provider, the deep lane from the settings.
        expect(model.calls.map((call) => call.model)).toEqual(["glm-4.5-air", "glm-5.3-flash"]);
      } finally {
        model.restore();
      }
    });
  });

  test("the environment names both models, over the settings and the defaults", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      process.env.THINNY_FAST_MODEL = "glm-air-de-test";
      process.env.THINNY_DEEP_MODEL = "glm-deep-de-test";
      const model = modelServer("Réponse.");
      try {
        const { assistant } = await start();
        await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        await assistant.handleMessage({
          text: "Analyse l'architecture du démon et propose une refonte",
          source: "text",
          language: "fr",
        });
        expect(model.calls.map((call) => call.model)).toEqual(["glm-air-de-test", "glm-deep-de-test"]);
      } finally {
        model.restore();
      }
    });
  });

  test("a streamed reply is read to its end, and its pieces go out as they come", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const model = streamServer([
        [
          `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant" } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Bien " } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: { content: "et toi ?" } }] })}\n\n`,
          "data: [DONE]\n\n",
        ],
      ]);
      try {
        const { db, assistant } = await start();
        db.updateSettings({ ttsEnabled: true, autoSpeakReplies: true });
        const deltas: AssistantReplyDelta[] = [];
        const spoken: string[] = [];
        orchestrator!.onEvent((event: ServerEvent) => {
          if (event.type === "assistant.reply_delta") deltas.push(event.payload);
          if (event.type === "assistant.speak") spoken.push(event.payload.speechText);
        });

        const reply = await assistant.handleMessage({ text: "Comment ça va ?", source: "voice", language: "fr" });
        expect(reply.replyText).toBe("Bien et toi ?");
        expect(deltas).toEqual([{ delta: "Bien ", language: "fr" }, { delta: "et toi ?", language: "fr" }]);
        // The whole reply stays the one the voice reads: nothing is said twice.
        expect(spoken).toEqual(["Bien et toi ?"]);
      } finally {
        model.restore();
      }
    });
  });

  test("what the model says before its tools is taken back, and the final answer stands", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const listProjects = `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: "call-1", type: "function", function: { name: "list_projects", arguments: "" } },
              ],
            },
          },
        ],
      })}\n\n`;
      const model = streamServer([
        [
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Je regarde." } }] })}\n\n`,
          listProjects,
          "data: [DONE]\n\n",
        ],
        [`data: ${JSON.stringify({ choices: [{ delta: { content: "Il y a deux projets." } }] })}\n\n`, "data: [DONE]\n\n"],
      ]);
      try {
        const { db, assistant } = await start();
        db.updateSettings({ ttsEnabled: true, autoSpeakReplies: true });
        const deltas: AssistantReplyDelta[] = [];
        orchestrator!.onEvent((event: ServerEvent) => {
          if (event.type === "assistant.reply_delta") deltas.push(event.payload);
        });

        const reply = await assistant.handleMessage({ text: "Quels sont mes projets ?", source: "voice", language: "fr" });
        expect(reply.replyText).toBe("Il y a deux projets.");
        expect(reply.actions.map((action) => action.tool)).toEqual(["list_projects"]);
        expect(deltas).toEqual([
          { delta: "Je regarde.", language: "fr" },
          { delta: "", language: "fr", reset: true },
          { delta: "Il y a deux projets.", language: "fr" },
        ]);
      } finally {
        model.restore();
      }
    });
  });

  test("an Anthropic reply streams the same way", async () => {
    await withoutKeyVariables(async () => {
      process.env.ANTHROPIC_API_KEY = "fake-anthropic-key-for-tests";
      const block = (index: number, extra: string) =>
        `event: ${extra}\ndata: ${JSON.stringify({ type: extra, index })}\n\n`;
      const model = streamServer([
        [
          'event: message_start\ndata: {"type":"message_start","message":{}}\n\n',
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Bonjour !" },
          })}\n\n`,
          block(0, "content_block_stop"),
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ],
      ]);
      try {
        const { db, assistant } = await start("anthropic");
        db.updateSettings({ ttsEnabled: true, autoSpeakReplies: true });
        const deltas: AssistantReplyDelta[] = [];
        orchestrator!.onEvent((event: ServerEvent) => {
          if (event.type === "assistant.reply_delta") deltas.push(event.payload);
        });

        const reply = await assistant.handleMessage({ text: "Salut", source: "voice", language: "fr" });
        expect(reply.replyText).toBe("Bonjour !");
        expect(deltas).toEqual([{ delta: "Bonjour !", language: "fr" }]);
        expect(model.calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");
      } finally {
        model.restore();
      }
    });
  });
});

describe("the tools the assistant proposes", () => {
  test("the delegate tool offers the agents the daemon holds that are not read-only", async () => {
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { thinny: new MockAdapter("thinny"), claude: new MockAdapter("claude"), codex: new MockAdapter("codex") },
    });
    await orchestrator.init();
    const assistant = new AssistantSupervisor(orchestrator);
    // getToolSchemas is private: the pin reads the same list the model is given.
    const schemas = (assistant as unknown as {
      getToolSchemas(): Array<{ name: string; input_schema: { properties?: { agentType?: { enum?: string[] } } } }>;
    }).getToolSchemas();
    const delegate = schemas.find((tool) => tool.name === "delegate");
    // The built-in agent is proposed, codex (read from its store alone) is not: the same walk
    // the run-time validation reads, never a second list written by hand.
    expect(delegate?.input_schema.properties?.agentType?.enum).toContain("thinny");
    expect(delegate?.input_schema.properties?.agentType?.enum).toContain("claude");
    expect(delegate?.input_schema.properties?.agentType?.enum).not.toContain("codex");
  });
});
