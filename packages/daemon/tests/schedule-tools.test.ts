import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR, DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { CONFIRMATION_TTL_MS } from "../src/assistant-confirmation";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";

class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Runnable unattended: these tests are all about the tasks. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };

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

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: false, nativeSessionId: null, outputText: "", summary: "not started" }),
    };
  }
}

// A local time: Sunday 13 December 2026 at 16:00. Tests may move it.
let clock = new Date(2026, 11, 13, 16, 0, 0).getTime();
const CLOCK_START = clock;

let orchestrator: ThinnyOrchestrator | null = null;
let projectFolder: string | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  if (projectFolder) {
    rmSync(projectFolder, { recursive: true, force: true });
    projectFolder = null;
  }
  clock = CLOCK_START;
});

async function start() {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ assistantProvider: "auto", language: "fr", assistantModel: "glm-5.3-flash", defaultAgent: "claude" });
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: new RecordingAdapter("claude"), hermes: new RecordingAdapter("hermes") },
    now: () => clock,
  });
  await orchestrator.init();
  // The assistant and the scheduler read the same clock.
  return { db, assistant: new AssistantSupervisor(orchestrator, { now: () => clock }) };
}

/** Registers a project the tests can name. */
function withProject(name: string, path: string): void {
  orchestrator!.db.upsertProject({
    id: `id-${name.toLowerCase()}`,
    name,
    path,
    defaultAgent: "claude",
    gitBranch: null,
  });
}

/** What the user says in the thread: the agreement is read there, never in the model. */
function userSays(db: ThinnyDatabase, text: string, at = clock + 1000): void {
  clock = at;
  db.addAssistantMessage({ role: "user", source: "text", language: "fr", text, speechText: null });
}

const MORNING = {
  title: "Résumé du matin",
  prompt: "Résume mes mails",
  agentType: "claude",
  timing: { kind: "daily", time: "07:26" },
};

type Outcome = { ok: boolean; result: unknown; action: { tool: string; ok: boolean; summary: string } };

function proposalId(outcome: Outcome): string {
  return (outcome.result as { id: string }).id;
}

describe("the tools of the scheduled tasks", () => {
  test("lists the tasks for the model", async () => {
    const { assistant } = await start();
    orchestrator!.schedules.create({ ...MORNING, agentType: "claude" });
    const listed = await assistant.executeTool("list_schedules", {});
    expect(listed.ok).toBe(true);
    const tasks = listed.result as Array<Record<string, unknown>>;
    expect(tasks.map((task) => [task.title, task.enabled, task.timing])).toEqual([
      ["Résumé du matin", true, { kind: "daily", time: "07:26" }],
    ]);
    expect(listed.action.summary).toBe("1 task(s)");
  });

  test("proposes a task without creating it, and creates it only once the user has agreed", async () => {
    const { db, assistant } = await start();
    const proposed = await assistant.executeTool("create_schedule", MORNING);
    expect(proposed.ok).toBe(true);
    expect((proposed.result as { waiting: boolean }).waiting).toBe(true);
    expect((proposed.result as { action: string }).action).toBe(
      'create the scheduled task "Résumé du matin" (daily at 07:26, claude)',
    );
    // The model is told to ask, and how to run it.
    expect(String((proposed.result as { note: string }).note)).toContain("confirm_action");
    expect(proposed.action.summary).toBe('Scheduled task proposed: "Résumé du matin" (daily at 07:26, claude)');
    expect(orchestrator!.schedules.list()).toEqual([]);

    // Nobody agreed yet.
    const early = await assistant.executeTool("confirm_action", { id: proposalId(proposed), accepted: true });
    expect(early.ok).toBe(false);
    expect((early.result as { error: string }).error).toContain("has not agreed");
    expect(orchestrator!.schedules.list()).toEqual([]);

    // A no is not an agreement.
    userSays(db, "Non", clock + 1000);
    const afterANo = await assistant.executeTool("confirm_action", { id: proposalId(proposed), accepted: true });
    expect(afterANo.ok).toBe(false);
    expect(orchestrator!.schedules.list()).toEqual([]);

    userSays(db, "Oui", clock + 2000);
    const done = await assistant.executeTool("confirm_action", { id: proposalId(proposed), accepted: true });
    expect(done.ok).toBe(true);
    expect((done.result as { done: boolean }).done).toBe(true);
    // The thread keeps the line of the confirmation the model gave.
    expect(done.action).toEqual({
      tool: "confirm_action",
      ok: true,
      summary: 'Scheduled task created: "Résumé du matin" (daily at 07:26, claude)',
    });

    const [schedule] = orchestrator!.schedules.list();
    expect(schedule.title).toBe("Résumé du matin");
    expect(schedule.agentType).toBe("claude");
    // Planned for the first 07:26 after the clock: the next morning.
    const planned = new Date(schedule.nextRunAt!);
    expect([planned.getDate(), planned.getHours(), planned.getMinutes()]).toEqual([14, 7, 26]);

    // The proposal is spent: it cannot run twice.
    const again = await assistant.executeTool("confirm_action", { id: proposalId(proposed), accepted: true });
    expect(again.ok).toBe(false);
    expect(orchestrator!.schedules.list()).toHaveLength(1);
  });

  test("takes the agent of the settings when the model names none", async () => {
    const { db, assistant } = await start();
    db.updateSettings({ defaultAgent: "hermes" });
    const proposed = await assistant.executeTool("create_schedule", {
      prompt: "Résume les fichiers modifiés",
      timing: { kind: "every", everyMinutes: 120 },
    });
    userSays(db, "Oui");
    const done = await assistant.executeTool("confirm_action", { id: proposalId(proposed), accepted: true });
    expect(done.ok).toBe(true);
    const [schedule] = orchestrator!.schedules.list();
    expect(schedule.agentType).toBe("hermes");
    expect(schedule.title).toBe("Résume les fichiers modifiés");
  });

  test("refuses a task on a project it does not know, and names the ones it knows", async () => {
    const { assistant } = await start();
    projectFolder = mkdtempSync(join(tmpdir(), "thinny-schedule-tools-"));
    withProject("ThinnyTT", projectFolder);

    const refused = await assistant.executeTool("create_schedule", {
      prompt: "Relance les conteneurs",
      timing: { kind: "daily", time: "08:00" },
      project: "docker",
    });
    expect(refused.ok).toBe(false);
    expect((refused.result as { error: string }).error).toBe('Unknown project: "docker". Known projects: ThinnyTT.');
    // Nothing is proposed on a guess.
    expect((refused.result as { waiting?: boolean }).waiting).toBeUndefined();
  });

  test("puts the task on the project the model named", async () => {
    const { db, assistant } = await start();
    projectFolder = mkdtempSync(join(tmpdir(), "thinny-schedule-tools-"));
    withProject("ThinnyTT", projectFolder);

    const proposed = await assistant.executeTool("create_schedule", {
      prompt: "Relance les tests",
      timing: { kind: "weekly", weekdays: [1, 5], time: "18:30" },
      project: "ThinnyTT",
      target: "new",
    });
    userSays(db, "Oui");
    await assistant.executeTool("confirm_action", { id: proposalId(proposed), accepted: true });
    const [schedule] = orchestrator!.schedules.list();
    expect(schedule.projectId).toBe("id-thinnytt");
    expect(schedule.cwd).toBe(projectFolder);
    expect(schedule.target).toBe("new");
    expect(schedule.timing).toEqual({ kind: "weekly", weekdays: [1, 5], time: "18:30" });
  });

  test("refuses a timing or an order it cannot read, and says why", async () => {
    const { assistant } = await start();
    const unreadable = await assistant.executeTool("create_schedule", {
      prompt: "Fais un point",
      timing: { kind: "sometimes" },
    });
    expect(unreadable.ok).toBe(false);
    expect((unreadable.result as { error: string }).error).toContain("timing.kind");
    const past = await assistant.executeTool("create_schedule", {
      prompt: "Fais un point",
      timing: { kind: "once", at: "2020-01-01T10:00:00Z" },
    });
    expect(past.ok).toBe(false);
    expect((past.result as { error: string }).error).toContain("in the future");
    const silent = await assistant.executeTool("create_schedule", { prompt: "   ", timing: { kind: "daily", time: "08:00" } });
    expect(silent.ok).toBe(false);
    expect((silent.result as { error: string }).error).toContain("prompt is required");
    expect(orchestrator!.schedules.list()).toEqual([]);
  });

  test("pauses and resumes a task by its id or its title, without asking", async () => {
    const { assistant } = await start();
    const first = orchestrator!.schedules.create({ ...MORNING, agentType: "claude" });
    orchestrator!.schedules.create({
      title: "Sauvegarde",
      prompt: "Sauvegarde",
      agentType: "claude",
      timing: { kind: "daily", time: "23:00" },
    });

    const paused = await assistant.executeTool("set_schedule_enabled", { id: first.id, enabled: false });
    expect(paused.ok).toBe(true);
    expect(paused.action.summary).toBe('Paused "Résumé du matin"');
    expect(orchestrator!.schedules.list().find((task) => task.id === first.id)!.enabled).toBe(false);

    // The title as a voice gives it: without its capitals, without its accents.
    const resumed = await assistant.executeTool("set_schedule_enabled", { id: "resume du matin", enabled: true });
    expect(resumed.ok).toBe(true);
    expect(resumed.action.summary).toBe('Resumed "Résumé du matin"');
    expect(orchestrator!.schedules.list().find((task) => task.id === first.id)!.enabled).toBe(true);

    const unknown = await assistant.executeTool("set_schedule_enabled", { id: "N'existe pas", enabled: false });
    expect(unknown.ok).toBe(false);
    expect((unknown.result as { error: string }).error).toContain("No task");

    orchestrator!.schedules.create({
      title: "Sauvegarde",
      prompt: "Autre sauvegarde",
      agentType: "claude",
      timing: { kind: "daily", time: "23:30" },
    });
    const ambiguous = await assistant.executeTool("set_schedule_enabled", { id: "Sauvegarde", enabled: false });
    expect(ambiguous.ok).toBe(false);
    expect((ambiguous.result as { error: string }).error).toContain("more than one task");
    expect(orchestrator!.schedules.list().every((task) => task.enabled)).toBe(true);
  });

  test("proposes a deletion without deleting it, and deletes only once the user has agreed", async () => {
    const { db, assistant } = await start();
    const task = orchestrator!.schedules.create({ ...MORNING, agentType: "claude" });
    const proposed = await assistant.executeTool("delete_schedule", { id: "résumé du matin" });
    expect(proposed.ok).toBe(true);
    expect((proposed.result as { action: string }).action).toBe('delete the scheduled task "Résumé du matin"');
    expect(proposed.action.summary).toBe('Deletion proposed: "Résumé du matin"');
    // Nothing is gone yet.
    expect(orchestrator!.schedules.list().some((item) => item.id === task.id)).toBe(true);

    userSays(db, "Non");
    const afterANo = await assistant.executeTool("confirm_action", { id: proposalId(proposed), accepted: true });
    expect(afterANo.ok).toBe(false);
    expect(orchestrator!.schedules.list().some((item) => item.id === task.id)).toBe(true);

    userSays(db, "Oui", clock + 1000);
    const done = await assistant.executeTool("confirm_action", { id: proposalId(proposed), accepted: true });
    expect(done.ok).toBe(true);
    expect(done.action).toEqual({ tool: "confirm_action", ok: true, summary: 'Deleted "Résumé du matin"' });
    expect(orchestrator!.schedules.list().some((item) => item.id === task.id)).toBe(false);

    const again = await assistant.executeTool("delete_schedule", { id: task.id });
    expect(again.ok).toBe(false);
  });

  test("a proposal the user refuses, or that nobody answers in time, is dropped", async () => {
    const { db, assistant } = await start();
    const first = await assistant.executeTool("create_schedule", MORNING);
    userSays(db, "Oui");
    const dropped = await assistant.executeTool("confirm_action", { id: proposalId(first), accepted: false });
    expect(dropped.ok).toBe(true);
    expect((dropped.result as { cancelled: boolean }).cancelled).toBe(true);
    const spent = await assistant.executeTool("confirm_action", { id: proposalId(first), accepted: true });
    expect(spent.ok).toBe(false);
    expect((spent.result as { error: string }).error).toContain("Nothing is waiting");

    const second = await assistant.executeTool("create_schedule", MORNING);
    userSays(db, "Oui", clock + CONFIRMATION_TTL_MS);
    const late = await assistant.executeTool("confirm_action", { id: proposalId(second), accepted: true });
    expect(late.ok).toBe(false);
    expect((late.result as { error: string }).error).toContain("Nothing is waiting");
    expect(orchestrator!.schedules.list()).toEqual([]);
  });
});

describe("AssistantSupervisor and a task asked for by voice", () => {
  // An invented key: the requests of these tests stop at the stand-in below.
  const SAVED = "fake-saved-key-for-tests";
  const KEY_VARS = [
    "THINNY_LLM_API_KEY",
    "ZAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "THINNY_LLM_BASE_URL",
  ] as const;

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

  type Answer = { toolCalls: Array<{ name: string; arguments: string }> } | { text: string };
  type Seen = {
    call: number;
    toolResults: number;
    /** The result of the last tool the loop ran, as the model reads it. */
    lastToolResult: Record<string, unknown>;
    system: string;
    tools: string[];
  };

  // Stands in for the model: it answers from what the request holds, that is what the loop already
  // gave it for the message being answered.
  function modelServer(answerFor: (seen: Seen) => Answer): { restore: () => void; calls: () => number } {
    const real = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        tools: Array<{ function: { name: string } }>;
        messages: Array<{ role: string; content: unknown }>;
      };
      calls += 1;
      const results = body.messages.filter((message) => message.role === "tool");
      const answer = answerFor({
        call: calls - 1,
        toolResults: results.length,
        lastToolResult: results.length
          ? (JSON.parse(String(results[results.length - 1]!.content)) as Record<string, unknown>)
          : {},
        system: String(body.messages[0]!.content),
        tools: body.tools.map((tool) => tool.function.name),
      });
      const message =
        "toolCalls" in answer
          ? {
              role: "assistant",
              content: null,
              tool_calls: answer.toolCalls.map((item, index) => ({
                id: `call-${calls}-${index}`,
                type: "function",
                function: item,
              })),
            }
          : { role: "assistant", content: answer.text };
      return new Response(JSON.stringify({ choices: [{ message }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    return { restore: () => void (globalThis.fetch = real), calls: () => calls };
  }

  const VOICE_ORDER = "Chaque matin à 7 h 26 résume mes mails";
  const ASKED = "Veux-tu que je crée cette tâche ?";
  const PROPOSAL = {
    name: "create_schedule",
    arguments: JSON.stringify({
      title: "Résumé des mails",
      prompt: "Résume mes mails dans Outlook",
      timing: { kind: "daily", time: "07:26" },
    }),
  };

  /** Confirms a proposal: its id is on the Waiting line of a later turn, else in the result of the tool. */
  function confirming(id: string): Answer {
    return { toolCalls: [{ name: "confirm_action", arguments: JSON.stringify({ id, accepted: true }) }] };
  }

  function waitingId(system: string): string {
    return system.match(/id: ([0-9a-f-]{36})\)/)?.[1] ?? "";
  }

  function proposeOnce(seen: Seen): Answer {
    return seen.toolResults === 0 ? { toolCalls: [PROPOSAL] } : { text: ASKED };
  }

  test("offers its tools to the model, proposes the task, and says what it would be", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      let first: Seen | null = null;
      const model = modelServer((seen) => {
        first ??= seen;
        return proposeOnce(seen);
      });
      try {
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: VOICE_ORDER, source: "voice", language: "fr" });
        expect(reply.replyText).toBe(ASKED);
        // The date, the weekday and the offset are in the prompt: a "demain à 8 h" can be resolved,
        // on the clock the scheduler will use.
        expect(first!.system).toMatch(/Now: dimanche 13 d[ée]cembre 2026, 16:00 \(UTC[+-]\d{2}:\d{2}\)\./);
        expect(first!.tools).toEqual(
          expect.arrayContaining([
            "list_schedules",
            "create_schedule",
            "set_schedule_enabled",
            "delete_schedule",
            "confirm_action",
          ]),
        );
        // The model asked: nothing exists until the user agrees.
        expect(reply.actions).toEqual([
          {
            tool: "create_schedule",
            ok: true,
            summary: 'Scheduled task proposed: "Résumé des mails" (daily at 07:26, claude)',
          },
        ]);
        expect(orchestrator!.schedules.list()).toEqual([]);
        expect(reply.missionId).toBeNull();
      } finally {
        model.restore();
      }
    });
  });

  test("a bare yes settles the proposal without asking the model", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const model = modelServer(proposeOnce);
      try {
        const { assistant } = await start();
        await assistant.handleMessage({ text: VOICE_ORDER, source: "voice", language: "fr" });
        const before = model.calls();

        const reply = await assistant.handleMessage({ text: "oui", source: "voice", language: "fr" });
        expect(model.calls()).toBe(before);
        expect(reply.replyText).toBe("C'est fait : tâche « Résumé des mails » créée, chaque jour à 07:26, avec claude.");
        expect(reply.actions).toEqual([
          {
            tool: "create_schedule",
            ok: true,
            summary: 'Scheduled task created: "Résumé des mails" (daily at 07:26, claude)',
          },
        ]);
        const [schedule] = orchestrator!.schedules.list();
        expect(schedule.title).toBe("Résumé des mails");
        expect(schedule.timing).toEqual({ kind: "daily", time: "07:26" });

        // The thread keeps the exchange.
        const texts = orchestrator!.db.listAssistantMessages().map((item) => `${item.role}: ${item.text}`);
        expect(texts.slice(-2)).toEqual([
          "user: oui",
          "assistant: C'est fait : tâche « Résumé des mails » créée, chaque jour à 07:26, avec claude.",
        ]);
      } finally {
        model.restore();
      }
    });
  });

  test("a bare no drops the proposal, without asking the model", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const model = modelServer(proposeOnce);
      try {
        const { assistant } = await start();
        await assistant.handleMessage({ text: VOICE_ORDER, source: "voice", language: "fr" });
        const before = model.calls();
        const reply = await assistant.handleMessage({ text: "non", source: "voice", language: "fr" });
        expect(model.calls()).toBe(before);
        expect(reply.replyText).toBe("D'accord, je n'en fais rien.");
        expect(reply.actions).toEqual([]);
        expect(orchestrator!.schedules.list()).toEqual([]);
      } finally {
        model.restore();
      }
    });
  });

  test("tells the model what is waiting, and lets it run it once the user agreed in writing", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const systems: string[] = [];
      // First turn: propose and ask. Second turn: run what was waiting.
      const model = modelServer((seen) => {
        systems.push(seen.system);
        if (seen.call === 0) return proposeOnce(seen);
        if (seen.toolResults === 0) return confirming(waitingId(seen.system));
        return { text: "C'est fait." };
      });
      try {
        const { assistant } = await start();
        await assistant.handleMessage({ text: VOICE_ORDER, source: "voice", language: "fr" });
        // Within the turn that proposes, the prompt was written before: nothing waits in it yet.
        expect(systems).toHaveLength(2);
        expect(systems.join("\n")).not.toContain("Waiting for a yes");

        const reply = await assistant.handleMessage({ text: "Oui, merci", source: "voice", language: "fr" });
        // The proposal, and its id, are in the prompt of the next turn, the one that may run it.
        expect(systems[2]).toContain(
          'Waiting for a yes from the user: create the scheduled task "Résumé des mails" (daily at 07:26, claude) (id: ',
        );
        expect(systems[2]).toContain("Do not run it before the user agrees");
        expect(reply.replyText).toBe("C'est fait.");
        expect(reply.actions.map((action) => [action.tool, action.ok])).toEqual([["confirm_action", true]]);
        expect(reply.actions[0]!.summary).toBe('Scheduled task created: "Résumé des mails" (daily at 07:26, claude)');
        expect(orchestrator!.schedules.list()).toHaveLength(1);
      } finally {
        model.restore();
      }
    });
  });

  test("the model cannot run a proposal the user did not agree to", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      // A model that jumps the question: it proposes, then confirms in the same turn.
      const model = modelServer((seen) => {
        if (seen.call === 0) return proposeOnce(seen);
        if (seen.toolResults === 0) return confirming(waitingId(seen.system));
        return { text: "Je lance ça." };
      });
      try {
        const { assistant } = await start();
        await assistant.handleMessage({ text: VOICE_ORDER, source: "voice", language: "fr" });
        // The order did not start with a yes: the confirmation is refused, and the model is told to ask.
        const reply = await assistant.handleMessage({ text: "Et à 9 h ?", source: "voice", language: "fr" });
        expect(reply.actions.map((action) => [action.tool, action.ok])).toEqual([["confirm_action", false]]);
        expect(reply.actions[0]!.summary).toContain("has not agreed");
        expect(orchestrator!.schedules.list()).toEqual([]);
      } finally {
        model.restore();
      }
    });
  });

  test("asks for the same task twice, and still creates nothing without a yes", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      // A model gone round in circles: it proposes again and again, then tries to confirm.
      let proposedId = "";
      const model = modelServer((seen) => {
        if (typeof seen.lastToolResult.id === "string") proposedId = seen.lastToolResult.id;
        if (seen.toolResults < 2) return { toolCalls: [PROPOSAL] };
        if (seen.toolResults === 2) return confirming(proposedId);
        return { text: "Veux-tu cette tâche ?" };
      });
      try {
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: VOICE_ORDER, source: "voice", language: "fr" });
        // The second identical proposal is refused by the loop guard; the confirmation by the user.
        expect(reply.actions.map((action) => action.ok)).toEqual([true, false, false]);
        expect(reply.actions[2]!.summary).toContain("has not agreed");
        expect(orchestrator!.schedules.list()).toEqual([]);
      } finally {
        model.restore();
      }
    });
  });
});
