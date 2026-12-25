import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import {
  AssistantFollowUps,
  followUpRequest,
  followUpSystemPrompt,
  type AssistantFollowUp,
} from "../src/assistant-followups";
import { ComputerUseService, type ComputerUseRunner } from "../src/computer-use";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { startQuietServer } from "./support/quietServer";

const out = (data: unknown) => ({ exitCode: 0, stdout: JSON.stringify(data), stderr: "" });

/** An agent whose turn ends when the test says so. */
class HeldAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  private release: (() => void) | null = null;
  private released: Promise<void> = Promise.resolve();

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

  /** The next turn waits until `end` is called. */
  public hold(): void {
    this.released = new Promise<void>((resolve) => {
      this.release = resolve;
    });
  }

  public end(): void {
    this.release?.();
    this.release = null;
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const text = `Mock ${this.agentType} completed: ${opts.prompt}`;
    return {
      handle: { cancel: async () => undefined },
      resultPromise: this.released.then(() => {
        opts.callbacks.onDelta?.(text);
        return { ok: true, nativeSessionId: `${this.agentType}-native`, outputText: text, summary: text };
      }),
    };
  }
}

function rig(options: { now?: () => number; maxCommandMs?: number; pollMs?: number } = {}) {
  const db = new ThinnyDatabase(":memory:");
  const announced: Array<{ text: string; language: string }> = [];
  const asked: Array<{ question: string; outcome: string; language: string }> = [];
  let answer: string | null = "Réponse du modèle.";
  const terminal = { text: "" };
  // A terminal that echoes what is typed in it, as the real one does.
  const runner: ComputerUseRunner = async (args) => {
    if (args[0] === "ax-tree") return out({ ok: true, nodes: [], texts: [terminal.text] });
    if (args[0] === "type") terminal.text += args[args.indexOf("--text") + 1] ?? "";
    return out({ ok: true });
  };
  const computerUse = new ComputerUseService({ getConfig: () => ({ enabled: true, requireApproval: false }), runner });
  const followUps = new AssistantFollowUps({
    db,
    computerUse,
    answer: async (question, outcome, language) => {
      asked.push({ question, outcome, language });
      return answer;
    },
    announce: (text, language) => {
      announced.push({ text, language });
    },
    ...(options.now ? { now: options.now } : {}),
    ...(options.maxCommandMs !== undefined ? { maxCommandMs: options.maxCommandMs } : {}),
    ...(options.pollMs !== undefined ? { pollMs: options.pollMs } : {}),
  });
  return {
    db,
    announced,
    asked,
    terminal,
    computerUse,
    followUps,
    setAnswer: (value: string | null) => {
      answer = value;
    },
  };
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    orchestrator.clearComputerUseSteps();
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const newSession = (
  db: ThinnyDatabase,
  title: string,
  extra: Partial<Parameters<ThinnyDatabase["createSession"]>[0]> = {},
) => db.createSession({ projectId: null, projectName: "Aucun", agentType: "claude", cwd: "/tmp/a", title, ...extra });

describe("a session the assistant started", () => {
  test("is announced in the conversation when its turn ends, with what it produced", async () => {
    const { db, announced, asked, followUps } = rig();
    const session = newSession(db, "Trier les exports");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Trie les exports du mois", language: "fr" });

    // At work: nothing is said.
    await followUps.check();
    expect(announced).toEqual([]);

    db.updateSession(session.id, { status: "completed", lastSummary: "12 exports triés dans exports/2026-12." });
    await followUps.check();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.question).toBe("Trie les exports du mois");
    expect(asked[0]!.outcome).toContain("12 exports triés dans exports/2026-12.");
    expect(asked[0]!.language).toBe("fr");
    expect(announced).toEqual([{ text: "Réponse du modèle.", language: "fr" }]);
    expect(db.listAssistantFollowUps("waiting")).toEqual([]);
    expect(db.listAssistantFollowUps()[0]!.status).toBe("done");
    // Said once.
    await followUps.check();
    expect(announced).toHaveLength(1);
  });

  test("a session that had already ended before the order is not announced, and nothing waits for it", async () => {
    const { db, announced, asked, followUps } = rig({ now: () => Date.parse("2026-12-19T00:30:00.000Z") });
    const session = newSession(db, "Déjà fini", {
      status: "completed",
      lastSummary: "Fini la veille.",
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    });
    expect(followUps.watchSession(session.id, { question: "Reprends", language: "fr" })).toBeNull();
    await followUps.check();
    expect(announced).toEqual([]);
    expect(asked).toEqual([]);
    expect(db.listAssistantFollowUps()).toEqual([]);
  });

  test("a session at rest, or one that is not there, has nothing to wait for", async () => {
    const { db, announced, followUps } = rig();
    const session = newSession(db, "Prête");
    expect(followUps.watchSession(session.id, { question: "Lance-la", language: "fr" })).toBeNull();
    expect(followUps.watchSession("no-such-session", { question: "Lance-la", language: "fr" })).toBeNull();
    await followUps.check();
    expect(announced).toEqual([]);
    expect(db.listAssistantFollowUps()).toEqual([]);
  });

  test("a turn that fails at once, before the order comes back, is still told", async () => {
    const { db, announced, asked, followUps } = rig();
    const session = newSession(db, "Raté d'entrée", { status: "error", lastSummary: "Error: agent binary not found" });
    expect(followUps.watchSession(session.id, { question: "Lance l'agent", language: "fr" })).not.toBeNull();
    await followUps.check();
    expect(asked).toHaveLength(1);
    expect(announced).toHaveLength(1);
  });

  test("a session in error is announced as a failure, by the daemon when the model gives nothing", async () => {
    const { db, announced, asked, followUps, setAnswer } = rig();
    setAnswer(null);
    const session = newSession(db, "Tâche");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Lance la tâche", language: "fr" });
    db.updateSession(session.id, { status: "error", lastSummary: "Error: usage limit reached" });
    await followUps.check();
    expect(asked[0]!.outcome).toContain("Error: usage limit reached");
    expect(announced).toHaveLength(1);
    expect(announced[0]!.text).toContain("usage limit reached");
    // A failure is not told as a success.
    expect(announced[0]!.text).not.toContain("terminé");
    expect(db.listAssistantFollowUps()[0]!.status).toBe("failed");
  });

  test("a session that ends well is told by the daemon, in the language of the user, when the model gives nothing", async () => {
    const { db, announced, followUps, setAnswer } = rig();
    setAnswer(null);
    const session = newSession(db, "Ranger la bibliothèque");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Range la bibliothèque", language: "en" });
    db.updateSession(session.id, { status: "completed", lastSummary: "42 files sorted." });
    await followUps.check();
    expect(announced).toEqual([{ text: 'The session "Ranger la bibliothèque" has finished its work. Summary: 42 files sorted.', language: "en" }]);
  });

  test("a failed session that ThinnyTT runs again is announced when that run ends, not before", async () => {
    let clock = Date.parse("2026-12-19T00:30:00.000Z");
    const { db, announced, followUps } = rig({ now: () => clock });
    const session = newSession(db, "Long calcul");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Fais le long calcul", language: "fr" });
    clock += 60_000;
    db.updateSession(session.id, {
      status: "error",
      lastSummary: "Error: usage limit reached",
      diagnosis: { kind: "quota", resetAt: clock + 3_600_000, retry: "reset" },
    });
    clock += 10_000;
    await followUps.check();
    expect(announced).toEqual([]);

    // ThinnyTT keeps its promise.
    db.updateSession(session.id, { status: "running" });
    db.updateSession(session.id, { status: "completed", lastSummary: "Calcul fait : 42." });
    clock += 10_000;
    await followUps.check();
    expect(announced).toHaveLength(1);
    expect(db.listAssistantFollowUps()[0]!.status).toBe("done");
  });

  test("a promise to run an order again that nothing kept is not waited for ever", async () => {
    let clock = Date.parse("2026-12-19T00:30:00.000Z");
    const { db, announced, asked, followUps, setAnswer } = rig({ now: () => clock });
    setAnswer(null);
    const session = newSession(db, "Long calcul");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Fais le long calcul", language: "fr" });
    clock += 60_000;
    db.updateSession(session.id, {
      status: "error",
      lastSummary: "Error: usage limit reached",
      diagnosis: { kind: "quota", resetAt: null, retry: "reset" },
    });
    // The base dates a change of status itself: the clock of the test is set on it after.
    db.updateSession(session.id, { statusSince: new Date(clock).toISOString() });
    clock += 6 * 60 * 60_000 - 1000;
    await followUps.check();
    expect(announced).toEqual([]);
    clock += 2000;
    await followUps.check();
    expect(asked).toHaveLength(1);
    expect(announced[0]!.text).toContain("usage limit reached");
    expect(db.listAssistantFollowUps()[0]!.status).toBe("failed");
  });

  test("a session waiting for an approval is left alone", async () => {
    const { db, announced, followUps } = rig();
    const session = newSession(db, "Tâche");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Lance la tâche", language: "fr" });
    db.updateSession(session.id, { status: "waiting_approval" });
    await followUps.check();
    expect(announced).toEqual([]);
    expect(db.listAssistantFollowUps("waiting")).toHaveLength(1);
  });

  test("a turn the owner cut is not announced", async () => {
    const { db, announced, followUps } = rig();
    const session = newSession(db, "Tâche");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Lance la tâche", language: "fr" });
    db.updateSession(session.id, { status: "idle", lastSummary: "Turn cancelled" });
    await followUps.check();
    expect(announced).toEqual([]);
    expect(db.listAssistantFollowUps()[0]!.status).toBe("dropped");
  });

  test("a session deleted while it works is dropped", async () => {
    const { db, announced, followUps } = rig();
    const session = newSession(db, "Tâche");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Lance la tâche", language: "fr" });
    db.deleteSession(session.id);
    await followUps.check();
    expect(announced).toEqual([]);
    expect(db.listAssistantFollowUps()[0]!.status).toBe("dropped");
  });

  test("a session still at work when the daemon stopped is announced by the next one", async () => {
    const { db, followUps } = rig();
    const session = newSession(db, "Longue");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Lance le long travail", language: "fr" });

    // The daemon comes back: it reads what waits in the base.
    const next: Array<{ text: string; language: string }> = [];
    const again = new AssistantFollowUps({
      db,
      computerUse: new ComputerUseService({
        getConfig: () => ({ enabled: true, requireApproval: false }),
        runner: async () => out({ ok: true }),
      }),
      answer: async () => "Le long travail est fini.",
      announce: (text, language) => {
        next.push({ text, language });
      },
    });
    db.updateSession(session.id, { status: "completed", lastSummary: "Tout est fait." });
    await again.check();
    expect(next).toEqual([{ text: "Le long travail est fini.", language: "fr" }]);
  });

  test("the service looks by itself while it runs, and no more once stopped", async () => {
    const { db, announced, followUps } = rig({ pollMs: 10 });
    const session = newSession(db, "Tâche");
    db.updateSession(session.id, { status: "running" });
    followUps.watchSession(session.id, { question: "Lance la tâche", language: "fr" });
    followUps.start();
    db.updateSession(session.id, { status: "completed", lastSummary: "Fait." });
    for (let i = 0; i < 50 && announced.length === 0; i++) await sleep(10);
    expect(announced).toHaveLength(1);
    followUps.stop();

    const later = newSession(db, "Plus tard");
    db.updateSession(later.id, { status: "running" });
    followUps.watchSession(later.id, { question: "Plus tard", language: "fr" });
    db.updateSession(later.id, { status: "completed", lastSummary: "Fait aussi." });
    await sleep(60);
    expect(announced).toHaveLength(1);
  });
});

describe("a command still running in a terminal", () => {
  const typed = 'sleep 40; echo " thinny:end:$?"';

  test("is announced when its end is read in the terminal", async () => {
    const { terminal, announced, asked, followUps } = rig();
    terminal.text = `➜  ${typed}\n`;
    followUps.watchCommand({ question: "Attends 40 secondes puis dis-moi", language: "fr", app: "Terminal", typed });
    await followUps.check();
    expect(announced).toEqual([]);

    terminal.text += "c'est fait\n thinny:end:0\n➜  ";
    await followUps.check();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.question).toBe("Attends 40 secondes puis dis-moi");
    // The user reads the command, not the line that marks its end.
    expect(asked[0]!.outcome).toContain("Command: sleep 40");
    expect(asked[0]!.outcome).not.toContain("thinny:end");
    expect(asked[0]!.outcome).toContain("c'est fait");
    expect(asked[0]!.outcome).toContain("exit code 0");
    expect(announced).toEqual([{ text: "Réponse du modèle.", language: "fr" }]);
  });

  test("is given up after its limit, and that is said", async () => {
    let clock = Date.parse("2026-12-19T00:30:00.000Z");
    const { terminal, announced, asked, followUps, setAnswer } = rig({ now: () => clock, maxCommandMs: 60_000 });
    setAnswer(null);
    terminal.text = `➜  ${typed}\n`;
    followUps.watchCommand({ question: "Lance le serveur", language: "fr", app: "Terminal", typed });
    clock += 61_000;
    terminal.text += "encore\n";
    await followUps.check();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.outcome).toContain("gave up");
    expect(announced).toHaveLength(1);
    // Without the model, the daemon says it in the language of the user.
    expect(announced[0]!.text).toBe(
      "J'ai renoncé à attendre la fin de la commande sleep 40 : elle tournait encore après 1 minute. Voici ce qu'elle a affiché : encore",
    );
  });

  test("is given up without quoting what the terminal shows once its line is gone", async () => {
    let clock = Date.parse("2026-12-19T00:30:00.000Z");
    const { terminal, announced, asked, followUps, setAnswer } = rig({ now: () => clock, maxCommandMs: 60_000 });
    setAnswer(null);
    followUps.watchCommand({ question: "Lance le serveur", language: "fr", app: "Terminal", typed });
    clock += 61_000;
    // Another tab is in front: what it shows is not the output of the command.
    terminal.text = "➜  cat mes-notes-privees.txt\n";
    await followUps.check();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.outcome).not.toContain("mes-notes-privees");
    expect(announced[0]!.text).toContain("renoncé");
    expect(announced[0]!.text).not.toContain("mes-notes-privees");
  });

  test("a command that ended with another status is told with it", async () => {
    const { terminal, announced, asked, followUps, setAnswer } = rig();
    setAnswer(null);
    terminal.text = `➜  ${typed}\ncat: nope: No such file or directory\n thinny:end:1\n➜  `;
    followUps.watchCommand({ question: "Montre-moi nope", language: "en", app: "Terminal", typed });
    await followUps.check();
    expect(asked[0]!.outcome).toContain("exit code 1");
    expect(announced[0]!.text).toBe(
      'The command sleep 40 ended with exit code 1. This is what it printed: cat: nope: No such file or directory',
    );
  });
});

describe("what a turn of the assistant leaves to be told", () => {
  async function start(rigged: ReturnType<typeof rig>, agent: HeldAdapter, watch: AssistantFollowUps = rigged.followUps) {
    const db = rigged.db;
    db.updateSettings({ assistantProvider: "deterministic", language: "fr", computerUseEnabled: true });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: agent, hermes: new HeldAdapter("hermes") },
      computerUse: rigged.computerUse,
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "ThinnyTT", path: "/tmp/thinnytt", defaultAgent: "claude" });
    const assistant = new AssistantSupervisor(orchestrator);
    assistant.followUps = watch;
    return assistant;
  }

  test("a follow-up that cannot be kept does not fail the launch it watches", async () => {
    const rigged = rig();
    const broken = {
      watchSession: () => {
        throw new Error("NOT NULL constraint failed");
      },
      watchCommand: () => {
        throw new Error("NOT NULL constraint failed");
      },
    } as unknown as AssistantFollowUps;
    const assistant = await start(rigged, new HeldAdapter("claude"), broken);
    const reply = await assistant.handleMessage({
      text: "Lance Claude Code sur ThinnyTT pour trier les exports",
      source: "text",
      language: "fr",
    });
    expect(reply.actions[0]).toMatchObject({ tool: "create_session", ok: true });
    expect(rigged.db.listSessions().some((session) => session.title === "trier les exports")).toBe(true);

    rigged.terminal.text = "➜  ";
    const res = await assistant.executeTool("computer_run_command", { command: "sleep 30", waitMs: 200 });
    expect(res.ok).toBe(true);
    expect(rigged.db.listAssistantFollowUps()).toEqual([]);
  });

  test("a session started from the conversation is watched for what was asked, and announced at its end", async () => {
    const rigged = rig();
    const agent = new HeldAdapter("claude");
    agent.hold();
    const assistant = await start(rigged, agent);
    await assistant.handleMessage({ text: "Lance Claude Code sur ThinnyTT pour trier les exports", source: "text", language: "fr" });

    const waiting = rigged.db.listAssistantFollowUps("waiting");
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.kind).toBe("session");
    expect(waiting[0]!.question).toBe("Lance Claude Code sur ThinnyTT pour trier les exports");
    expect(rigged.announced).toEqual([]);

    agent.end();
    for (let i = 0; i < 40 && rigged.db.getSession(waiting[0]!.sessionId!)?.status !== "completed"; i++) await sleep(25);
    await rigged.followUps.check();
    expect(rigged.announced).toEqual([{ text: "Réponse du modèle.", language: "fr" }]);
    expect(rigged.asked[0]!.question).toBe("Lance Claude Code sur ThinnyTT pour trier les exports");
    // The model is told what the session was asked to do, and not only what the user said.
    expect(rigged.asked[0]!.outcome).toContain("trier les exports");
  });

  test("a command that runs still is watched for what was asked, and announced at its end", async () => {
    const rigged = rig();
    rigged.terminal.text = "➜  ";
    const assistant = await start(rigged, new HeldAdapter("claude"));
    // The question of the turn is what the tool is answering.
    await assistant.handleMessage({ text: "Combien de Go dans Documents ?", source: "text", language: "fr" });
    const res = await assistant.executeTool("computer_run_command", { command: "sleep 30", waitMs: 200 });
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({ stillRunning: true });

    const waiting = rigged.db.listAssistantFollowUps("waiting");
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.kind).toBe("command");
    expect(waiting[0]!.question).toBe("Combien de Go dans Documents ?");
    expect(waiting[0]!.typed).toContain("sleep 30");

    rigged.terminal.text = `➜  ${waiting[0]!.typed}\n22G\n thinny:end:0\n➜  `;
    await rigged.followUps.check();
    expect(rigged.asked[0]!.outcome).toContain("22G");
    expect(rigged.announced).toEqual([{ text: "Réponse du modèle.", language: "fr" }]);
  });
});

describe("what the model is asked when work ends", () => {
  test("the request says what was asked and what came of it", () => {
    const request = followUpRequest(
      "C'est quoi les 203 Go dans Documents ?",
      "Command: du -h -d 1 ~/Documents | sort -rh | head -25\nOutput:\n22G\tDocuments\n20G\twag3s",
    );
    expect(request).toContain("C'est quoi les 203 Go dans Documents ?");
    expect(request).toContain("20G\twag3s");
  });

  test("the model is asked for a short answer to be read aloud, in the language of the user, without an em dash", () => {
    const french = followUpSystemPrompt("Alfred", "fr");
    expect(french).toContain("French");
    expect(followUpSystemPrompt("Alfred", "en")).toContain("English");
    for (const text of [french, followUpSystemPrompt("Alfred", "en")]) {
      expect(text).toContain("Alfred");
      expect(text).toContain("read aloud");
      expect(text).not.toContain("—");
    }
  });
});

describe("the daemon", () => {
  test("tells in the conversation when a session launched from it ends, and stops looking when it stops", async () => {
    const server = await startQuietServer({ ownAssistant: true });
    try {
      const { record } = server.project("ThinnyTT");
      const followUps = server.assistant.followUps;
      expect(followUps).not.toBeNull();

      const res = await server.call("POST", "/api/assistant/message", {
        text: `Lance Claude Code sur ${record.name} pour trier les exports`,
        source: "text",
      });
      expect(res.status).toBe(200);
      expect(server.db.listAssistantFollowUps("waiting")).toHaveLength(1);

      // The daemon looks by itself: here it is made to look at once.
      await followUps!.check();
      const told = server.db
        .listAssistantMessages()
        .filter((message) => message.role === "assistant" && message.source === "autonomous");
      expect(told).toHaveLength(1);
      expect(told[0]!.text).toContain("trier les exports");
      expect(told[0]!.text).toContain("Done.");
    } finally {
      await server.stop();
    }
    expect((server.assistant.followUps as unknown as { timer: unknown }).timer).toBeNull();
  });

  test("an assistant handed over is taken as it is: nothing is wired behind its back", async () => {
    const server = await startQuietServer();
    try {
      expect(server.assistant.followUps).toBeNull();
    } finally {
      await server.stop();
    }
  });
});
