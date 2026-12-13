import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR, type AgentAvailability, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { JarvisSupervisor } from "../src/jarvis";
import { ThinnyOrchestrator } from "../src/orchestrator";

class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;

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

// A local time: Sunday 13 December 2026 at 16:00.
const CLOCK = new Date(2026, 11, 13, 16, 0, 0);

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
});

async function start() {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ jarvisProvider: "auto", language: "fr", jarvisModel: "glm-5.3-flash" });
  const adapter = new RecordingAdapter("claude");
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: adapter, hermes: new RecordingAdapter("hermes") },
    now: () => CLOCK.getTime(),
  });
  await orchestrator.init();
  // The assistant and the scheduler read the same clock.
  return { db, jarvis: new JarvisSupervisor(orchestrator, { now: () => CLOCK.getTime() }) };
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

describe("the tools of the scheduled tasks", () => {
  test("lists the tasks for the model", async () => {
    const { jarvis } = await start();
    orchestrator!.schedules.create({
      title: "Résumé du matin",
      prompt: "Résume mes mails",
      agentType: "claude",
      timing: { kind: "daily", time: "07:26" },
    });
    const listed = await jarvis.executeTool("list_schedules", {});
    expect(listed.ok).toBe(true);
    const tasks = listed.result as Array<Record<string, unknown>>;
    expect(tasks.map((task) => [task.title, task.enabled, task.timing])).toEqual([
      ["Résumé du matin", true, { kind: "daily", time: "07:26" }],
    ]);
    expect(listed.action.summary).toBe("1 task(s)");
  });

  test("creates a task from what the model understood, and tells the thread what was created", async () => {
    const { jarvis } = await start();
    const created = await jarvis.executeTool("create_schedule", {
      title: "Résumé du matin",
      prompt: "Résume mes mails",
      agentType: "claude",
      timing: { kind: "daily", time: "07:26" },
    });
    expect(created.ok).toBe(true);
    expect(created.action.summary).toBe('Scheduled task created: "Résumé du matin" (daily at 07:26, claude)');
    expect(created.action.summary).not.toContain("\u2014");

    const [schedule] = orchestrator!.schedules.list();
    expect(schedule.title).toBe("Résumé du matin");
    expect(schedule.agentType).toBe("claude");
    // Planned for the first 07:26 after the clock: the next morning.
    const planned = new Date(schedule.nextRunAt!);
    expect([planned.getDate(), planned.getHours(), planned.getMinutes()]).toEqual([14, 7, 26]);
    // The model is told to say what was created, and how to undo it.
    expect(String((created.result as { note: string }).note)).toContain("Tell the user");
  });

  test("takes the agent of the settings when the model names none", async () => {
    const { db, jarvis } = await start();
    db.updateSettings({ defaultAgent: "hermes" });
    await jarvis.executeTool("create_schedule", {
      prompt: "Résume les fichiers modifiés",
      timing: { kind: "every", everyMinutes: 120 },
    });
    const [schedule] = orchestrator!.schedules.list();
    expect(schedule.agentType).toBe("hermes");
    expect(schedule.title).toBe("Résume les fichiers modifiés");
  });

  test("refuses a task on a project it does not know, and names the ones it knows", async () => {
    const { jarvis } = await start();
    projectFolder = mkdtempSync(join(tmpdir(), "thinny-schedule-tools-"));
    withProject("ThinnyTT", projectFolder);

    const refused = await jarvis.executeTool("create_schedule", {
      prompt: "Relance les conteneurs",
      timing: { kind: "daily", time: "08:00" },
      project: "docker",
    });
    expect(refused.ok).toBe(false);
    expect((refused.result as { error: string }).error).toBe('Unknown project: "docker". Known projects: ThinnyTT.');
    // Nothing was created on a guess.
    expect(orchestrator!.schedules.list()).toEqual([]);
  });

  test("puts the task on the project the model named", async () => {
    const { jarvis } = await start();
    projectFolder = mkdtempSync(join(tmpdir(), "thinny-schedule-tools-"));
    withProject("ThinnyTT", projectFolder);

    const created = await jarvis.executeTool("create_schedule", {
      prompt: "Relance les tests",
      timing: { kind: "weekly", weekdays: [1, 5], time: "18:30" },
      project: "ThinnyTT",
      target: "new",
    });
    expect(created.ok).toBe(true);
    const [schedule] = orchestrator!.schedules.list();
    expect(schedule.projectId).toBe("id-thinnytt");
    expect(schedule.cwd).toBe(projectFolder);
    expect(schedule.target).toBe("new");
    expect(schedule.timing).toEqual({ kind: "weekly", weekdays: [1, 5], time: "18:30" });
  });

  test("refuses a timing it cannot read, and says why", async () => {
    const { jarvis } = await start();
    const refused = await jarvis.executeTool("create_schedule", {
      prompt: "Fais un point",
      timing: { kind: "sometimes" },
    });
    expect(refused.ok).toBe(false);
    expect((refused.result as { error: string }).error).toContain("timing.kind");
    const past = await jarvis.executeTool("create_schedule", {
      prompt: "Fais un point",
      timing: { kind: "once", at: "2020-01-01T10:00:00Z" },
    });
    expect(past.ok).toBe(false);
    expect((past.result as { error: string }).error).toContain("in the future");
    expect(orchestrator!.schedules.list()).toEqual([]);
  });

  test("pauses and resumes a task by its id or its title, and refuses a title that is not one task", async () => {
    const { jarvis } = await start();
    const first = orchestrator!.schedules.create({
      title: "Résumé du matin",
      prompt: "Résume mes mails",
      agentType: "claude",
      timing: { kind: "daily", time: "07:26" },
    });
    orchestrator!.schedules.create({
      title: "Sauvegarde",
      prompt: "Sauvegarde",
      agentType: "claude",
      timing: { kind: "daily", time: "23:00" },
    });

    const paused = await jarvis.executeTool("set_schedule_enabled", { id: first.id, enabled: false });
    expect(paused.ok).toBe(true);
    expect(paused.action.summary).toBe('Paused "Résumé du matin"');
    expect(orchestrator!.schedules.list().find((task) => task.id === first.id)!.enabled).toBe(false);

    // The title as a voice gives it: without its capitals, without its accents.
    const resumed = await jarvis.executeTool("set_schedule_enabled", { id: "resume du matin", enabled: true });
    expect(resumed.ok).toBe(true);
    expect(resumed.action.summary).toBe('Resumed "Résumé du matin"');
    expect(orchestrator!.schedules.list().find((task) => task.id === first.id)!.enabled).toBe(true);

    const unknown = await jarvis.executeTool("set_schedule_enabled", { id: "N'existe pas", enabled: false });
    expect(unknown.ok).toBe(false);
    expect((unknown.result as { error: string }).error).toContain("No task");

    orchestrator!.schedules.create({
      title: "Sauvegarde",
      prompt: "Autre sauvegarde",
      agentType: "claude",
      timing: { kind: "daily", time: "23:30" },
    });
    const ambiguous = await jarvis.executeTool("set_schedule_enabled", { id: "Sauvegarde", enabled: false });
    expect(ambiguous.ok).toBe(false);
    expect((ambiguous.result as { error: string }).error).toContain("more than one task");
    expect(orchestrator!.schedules.list().every((task) => task.enabled)).toBe(true);
  });

  test("deletes a task by its title", async () => {
    const { jarvis } = await start();
    const task = orchestrator!.schedules.create({
      title: "Résumé du matin",
      prompt: "Résume mes mails",
      agentType: "claude",
      timing: { kind: "daily", time: "07:26" },
    });
    const deleted = await jarvis.executeTool("delete_schedule", { id: "résumé du matin" });
    expect(deleted.ok).toBe(true);
    expect(deleted.action.summary).toBe('Deleted "Résumé du matin"');
    expect(orchestrator!.schedules.list().some((item) => item.id === task.id)).toBe(false);

    const again = await jarvis.executeTool("delete_schedule", { id: task.id });
    expect(again.ok).toBe(false);
  });
});

describe("JarvisSupervisor and a task asked for by voice", () => {
  // An invented key: the request of this test stops at the stand-in below.
  const SAVED = "fake-saved-key-for-tests";
  const KEY_VARS = [
    "JARVIS_LLM_API_KEY",
    "ZAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "JARVIS_LLM_BASE_URL",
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
  type Seen = { toolResults: number; system: string; tools: string[] };

  // Stands in for the model: it answers from what the request holds, that is what the loop already
  // gave it for the message being answered.
  function modelServer(answerFor: (seen: Seen) => Answer): { restore: () => void } {
    const real = globalThis.fetch;
    let request = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        tools: Array<{ function: { name: string } }>;
        messages: Array<{ role: string; content: unknown }>;
      };
      const answer = answerFor({
        toolResults: body.messages.filter((message) => message.role === "tool").length,
        system: String(body.messages[0]!.content),
        tools: body.tools.map((tool) => tool.function.name),
      });
      request += 1;
      const message =
        "toolCalls" in answer
          ? {
              role: "assistant",
              content: null,
              tool_calls: answer.toolCalls.map((item, index) => ({
                id: `call-${request}-${index}`,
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
    return { restore: () => void (globalThis.fetch = real) };
  }

  const MORNING_TASK = {
    name: "create_schedule",
    arguments: JSON.stringify({
      title: "Résumé des mails",
      prompt: "Résume mes mails dans Outlook",
      timing: { kind: "daily", time: "07:26" },
    }),
  };

  test("offers its four tools to the model, and creates the task it understood", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      let seen: Seen | null = null;
      const model = modelServer((request) => {
        seen ??= request;
        return request.toolResults === 0
          ? { toolCalls: [MORNING_TASK] }
          : { text: "C'est noté : chaque matin à 7 h 26." };
      });
      try {
        const { jarvis } = await start();
        const reply = await jarvis.handleMessage({
          text: "Chaque matin à 7 h 26 résume mes mails",
          source: "voice",
          language: "fr",
        });
        expect(reply.replyText).toBe("C'est noté : chaque matin à 7 h 26.");
        // The date, the weekday and the offset are in the prompt: a "demain à 8 h" can be resolved,
        // on the clock the scheduler will use.
        expect(seen!.system).toMatch(/Now: dimanche 13 d[ée]cembre 2026, 16:00 \(UTC[+-]\d{2}:\d{2}\)\./);
        expect(seen!.tools).toEqual(
          expect.arrayContaining(["list_schedules", "create_schedule", "set_schedule_enabled", "delete_schedule"]),
        );

        const [schedule] = orchestrator!.schedules.list();
        expect(schedule.title).toBe("Résumé des mails");
        expect(schedule.timing).toEqual({ kind: "daily", time: "07:26" });
        expect(reply.actions).toEqual([
          {
            tool: "create_schedule",
            ok: true,
            summary: 'Scheduled task created: "Résumé des mails" (daily at 07:26, claude)',
          },
        ]);
        // The task reaches the connected interfaces, as one created in the form would.
        expect(reply.missionId).toBeNull();
      } finally {
        model.restore();
      }
    });
  });

  test("creates the task once when the model asks for it twice", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      // A model gone round in circles: it asks for the same task until it is answered.
      const model = modelServer((request) =>
        request.toolResults < 2 ? { toolCalls: [MORNING_TASK] } : { text: "C'est noté." },
      );
      try {
        const { jarvis } = await start();
        const reply = await jarvis.handleMessage({
          text: "Chaque matin résume mes mails",
          source: "voice",
          language: "fr",
        });
        expect(orchestrator!.schedules.list()).toHaveLength(1);
        expect(reply.actions.map((action) => action.ok)).toEqual([true, false]);
        expect(reply.actions[1]!.summary).toContain("Refused");
      } finally {
        model.restore();
      }
    });
  });
});
