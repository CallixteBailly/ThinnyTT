// @daemon-test offline
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ScheduleRun, type ServerEvent } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import type { PushSessionEventPayload } from "../src/push-notifier";

/**
 * The three events of the daemon that send a push: a turn of a session run by the daemon that
 * ends in completed or in error, an approval that waits for the owner, and a scheduled task
 * whose run ends in error. Everything goes through a fake sender that counts its calls: nothing
 * leaves the machine, and no push service is stood up, not even on the loopback.
 */

/** The clock of the tests, moved by hand: the dedup of one minute must not wait a real minute. */
let nowMs = Date.parse("2026-01-01T00:00:00.000Z");
const clock = (): number => nowMs;

class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities;
  private readonly handler: (opts: StartTurnOptions) => TurnResult | Promise<TurnResult>;

  constructor(agentType: AgentType, handler: (opts: StartTurnOptions) => TurnResult | Promise<TurnResult>, unattended = false) {
    this.agentType = agentType;
    this.capabilities = { ...DEFAULT_CAPABILITIES, unattended };
    this.handler = handler;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/${this.agentType}`,
      acpAvailable: false,
      version: "1.0.0",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve(this.handler(opts)),
    };
  }
}

const fails = (): Promise<TurnResult> =>
  Promise.resolve({ ok: false, nativeSessionId: "n-err", outputText: "", summary: "It broke", error: "It broke" });
const completes = (): Promise<TurnResult> =>
  Promise.resolve({ ok: true, nativeSessionId: "n-ok", outputText: "Done", summary: "Done" });
/** A plain value, so the same shape settles a held turn or answers one that starts. */
const cancelled = (): TurnResult => ({ ok: true, cancelled: true, nativeSessionId: null, outputText: "", summary: "Cancelled" });

/** An agent that captures its callbacks and whose turn ends only when the test settles it. */
function silentAgent(unattended = false): {
  adapter: AgentAdapter;
  callbacks: () => StartTurnOptions["callbacks"] | undefined;
  settle: (result: TurnResult) => void;
} {
  let callbacks: StartTurnOptions["callbacks"] | undefined;
  let settle: ((result: TurnResult) => void) | null = null;
  const adapter = new ScriptedAdapter("claude", (opts) => {
    callbacks = opts.callbacks;
    return new Promise<TurnResult>((resolve) => {
      settle = resolve;
    });
  }, unattended);
  return { adapter, callbacks: () => callbacks, settle: (result) => settle?.(result) };
}

/** A sender that counts what it is handed. */
function recordingSender(): { sender: (payload: PushSessionEventPayload) => void; events: PushSessionEventPayload[] } {
  const events: PushSessionEventPayload[] = [];
  return { events, sender: (payload) => events.push(payload) };
}

/** A sender that throws: a push must never break what raised it. */
function throwingSender(): (payload: PushSessionEventPayload) => void {
  return () => {
    throw new Error("the phone is out of reach");
  };
}

interface Rig {
  orchestrator: ThinnyOrchestrator;
  db: ThinnyDatabase;
  folder: string;
  events: PushSessionEventPayload[];
}

const rigs: Rig[] = [];

async function rig(options: {
  sender: (payload: PushSessionEventPayload) => void;
  adapters?: Partial<Record<AgentType, AgentAdapter>>;
  pushOn?: boolean;
  withSubscription?: boolean;
}): Promise<Rig> {
  const folder = mkdtempSync(join(tmpdir(), "thinny-push-events-"));
  const db = new ThinnyDatabase(join(folder, "thinny.db"));
  db.updateSettings({ autoRetryFailedTurns: false, ...(options.pushOn ? { pushNotificationsEnabled: true } : {}) });
  if (options.withSubscription) insertSubscription(db);
  const orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    now: clock,
    voiceRunsDir: join(folder, "runs"),
    readinessFilePath: null,
    adapters: {
      claude: options.adapters?.claude ?? new ScriptedAdapter("claude", fails),
      zcode: options.adapters?.zcode ?? new ScriptedAdapter("zcode", completes),
      hermes: options.adapters?.hermes ?? new ScriptedAdapter("hermes", completes),
      ...options.adapters,
    },
  });
  orchestrator.pushSender = options.sender;
  await orchestrator.init();
  const mounted = { orchestrator, db, folder, events: [] as PushSessionEventPayload[] };
  rigs.push(mounted);
  return mounted;
}

/** A paired phone with one subscription, whose keys are made on the spot (no key is ever pasted). */
function insertSubscription(db: ThinnyDatabase): void {
  const device = db.createRemoteDevice({ name: "Phone", tokenHash: `hash-${crypto.randomUUID()}`, createdAt: new Date(clock()).toISOString() });
  const point = new Uint8Array(65);
  point[0] = 0x04;
  db.keepPushSubscription({
    deviceId: device.id,
    endpoint: "https://updates.push.services.mozilla.com/send/test-only",
    p256dh: Buffer.from(point).toString("base64url"),
    auth: Buffer.from(new Uint8Array(16).fill(7)).toString("base64url"),
    createdAt: new Date(clock()).toISOString(),
  });
}

afterEach(async () => {
  while (rigs.length > 0) {
    const mounted = rigs.pop()!;
    await mounted.orchestrator.shutdown();
    mounted.db.close();
    rmSync(mounted.folder, { recursive: true, force: true });
  }
});

describe("the push of a turn that ends", () => {
  test("a turn that completes sends one turn_ended, named and cut at 80 characters", async () => {
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true, adapters: { claude: new ScriptedAdapter("claude", completes) } });
    const longTitle = "Long-running build and test order for the release branch of the storefront, with lint";
    expect(longTitle.length).toBeGreaterThan(80);
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: longTitle,
      prompt: "run the build",
    });
    await turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("completed");
    expect(events.length).toBe(1);
    const payload = events[0]!;
    expect(payload.type).toBe("turn_ended");
    expect(payload.state).toBe("completed");
    expect(payload.sessionId).toBe(session.id);
    expect(payload.title).toBe(longTitle.slice(0, 80));
    expect(payload.at).toBeTruthy();
    // The payload says nothing of the work: no message, no summary, no path, no project.
    expect(Object.keys(payload).sort()).toEqual(["at", "sessionId", "state", "title", "type"]);
  });

  test("a turn that ends in error sends one turn_ended with the state error", async () => {
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true });
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Doomed order",
      prompt: "fail please",
    });
    await turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("error");
    expect(events.length).toBe(1);
    expect(events[0]?.type).toBe("turn_ended");
    expect(events[0]?.state).toBe("error");
    expect(events[0]?.sessionId).toBe(session.id);
    expect(events[0]?.title).toBe("Doomed order");
  });

  test("a session that goes from running to idle sends nothing", async () => {
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true, adapters: { claude: new ScriptedAdapter("claude", cancelled) } });
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Cut short",
      prompt: "an order the owner cuts",
    });
    await turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("idle");
    expect(events.length).toBe(0);
  });

  test("a sender that throws leaves the session in the state it should have", async () => {
    const mounted = await rig({ sender: throwingSender(), pushOn: true, withSubscription: true });
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Unreachable phone",
      prompt: "fail please",
    });
    await turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("error");
    // The daemon goes on: a later turn still ends as it should.
    const again = mounted.orchestrator.retrySession(session.id, "fail again");
    await again!.turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("error");
  });

  test("a session that ends twice in a minute sends once, and again after the minute", async () => {
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true });
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Flaky order",
      prompt: "fail please",
    });
    await turnPromise;
    expect(events.length).toBe(1);

    // The same session ends again half a minute later: nothing more is sent.
    nowMs += 30_000;
    const second = mounted.orchestrator.retrySession(session.id);
    await second!.turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("error");
    expect(events.length).toBe(1);

    // Past the minute, the next end is told again.
    nowMs += 31_000;
    const third = mounted.orchestrator.retrySession(session.id);
    await third!.turnPromise;
    expect(events.length).toBe(2);
    expect(events[1]?.sessionId).toBe(session.id);
  });

  test("a subagent that fails, then its mother that completes within the minute, gives two pushes", async () => {
    // The child's turn fails, the mother's own turn completes: two ends, two pushes, both naming
    // the mother, and the phone never keeps "error" for a session that in fact completed.
    let childId = "";
    const claude = new ScriptedAdapter("claude", (opts) => (opts.sessionId === childId ? fails() : completes()));
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true, adapters: { claude } });
    const mother = mounted.db.createSession({
      projectId: null,
      projectName: "Tests",
      agentType: "claude",
      cwd: mounted.folder,
      title: "The mother session",
      status: "idle",
      origin: "managed",
    });
    const child = mounted.db.createSession({
      projectId: null,
      projectName: "Tests",
      agentType: "claude",
      cwd: mounted.folder,
      title: "a subagent the mother launched",
      status: "idle",
      origin: "managed",
      nativeSessionId: "native-child",
      parentNativeId: "native-mother",
      parentSessionId: mother.id,
      subagentType: "explorer",
    });
    childId = child.id;

    const childTurn = mounted.orchestrator.sendMessageToSession(child.id, "fail please");
    await childTurn.turnPromise;
    expect(mounted.db.getSession(child.id)?.status).toBe("error");
    expect(events.length).toBe(1);
    expect(events[0]?.type).toBe("turn_ended");
    expect(events[0]?.state).toBe("error");
    expect(events[0]?.sessionId).toBe(mother.id);

    const motherTurn = mounted.orchestrator.sendMessageToSession(mother.id, "succeed please");
    await motherTurn.turnPromise;
    expect(mounted.db.getSession(mother.id)?.status).toBe("completed");
    expect(events.length).toBe(2);
    expect(events[1]?.type).toBe("turn_ended");
    expect(events[1]?.state).toBe("completed");
    expect(events[1]?.sessionId).toBe(mother.id);
  });

  test("a sender that throws does not burn the minute: the next end of the same session is told", async () => {
    const events: PushSessionEventPayload[] = [];
    let throwNext = true;
    const sender = (payload: PushSessionEventPayload): void => {
      if (throwNext) {
        throwNext = false;
        throw new Error("the phone is out of reach");
      }
      events.push(payload);
    };
    const mounted = await rig({ sender, pushOn: true, withSubscription: true });
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Thrown once",
      prompt: "fail please",
    });
    await turnPromise;
    expect(events.length).toBe(0);

    // The same session ends again within the minute: the failed send must not count as sent.
    const second = mounted.orchestrator.retrySession(session.id);
    await second!.turnPromise;
    expect(events.length).toBe(1);
    expect(events[0]?.type).toBe("turn_ended");
    expect(events[0]?.sessionId).toBe(session.id);
  });

  test("a send held back by the minute says so in the log of the daemon", async () => {
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true });
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Held back",
      prompt: "fail please",
    });
    await turnPromise;
    expect(events.length).toBe(1);

    const logged: string[] = [];
    const spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(" "));
    });
    try {
      nowMs += 30_000;
      const second = mounted.orchestrator.retrySession(session.id);
      await second!.turnPromise;
      expect(events.length).toBe(1);
      expect(logged.some((line) => line.includes("[push] held back"))).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("the push of an approval that waits", () => {
  test("an approval created sends one waiting, and its resolution sends nothing", async () => {
    const agent = silentAgent();
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true, adapters: { claude: agent.adapter } });
    // The card waits only under "ask": the agents are allowed everything by default.
    mounted.db.updateSettings({ agentApprovals: "ask" });
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Asking turn",
      prompt: "ask before acting",
    });
    const decision = agent.callbacks()?.onApprovalRequest?.({ toolName: "Bash", description: "erase a folder", payload: {} });
    expect(events.length).toBe(1);
    expect(events[0]?.type).toBe("waiting");
    expect(events[0]?.sessionId).toBe(session.id);
    expect(events[0]?.title).toBe("Asking turn");
    // The work is not completed: it waits for the owner, which the payload says with the state error.
    expect(events[0]?.state).toBe("error");

    const approval = mounted.db.listApprovals("pending")[0]!;
    mounted.orchestrator.resolveApproval(approval.id, "deny");
    expect(await decision).toBe("deny");
    expect(events.length).toBe(1);

    // The turn then ends in idle: still nothing.
    agent.settle(cancelled());
    await turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("idle");
    expect(events.length).toBe(1);
  });
});

describe("the push of a task whose run fails", () => {
  test("a scheduled task whose run ends in error sends one schedule_failed with its id", async () => {
    const claude = new ScriptedAdapter("claude", fails, true);
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true, adapters: { claude } });
    const gone = join(mounted.folder, "vanished");
    const schedule = mounted.orchestrator.schedules.create({
      title: "Nightly sweep",
      prompt: "sweep the folder",
      agentType: "claude",
      timing: { kind: "every", everyMinutes: 60 },
      target: "reuse",
      cwd: gone,
    });
    const run = await mounted.orchestrator.schedules.runNow(schedule.id);
    expect(run?.status).toBe("failed");
    expect(events.length).toBe(1);
    expect(events[0]?.type).toBe("schedule_failed");
    expect(events[0]?.scheduleId).toBe(schedule.id);
    expect(events[0]?.title).toBe("Nightly sweep");
    expect(events[0]?.state).toBe("error");
    expect(events[0]?.sessionId).toBeUndefined();
  });

  test("a run of a task is told on the link the moment it is recorded", async () => {
    // Unattended: the scheduler only hands a task to an agent that may run alone.
    const agent = silentAgent(true);
    const mounted = await rig({ sender: () => undefined, adapters: { claude: agent.adapter } });
    const events: ServerEvent[] = [];
    mounted.orchestrator.onEvent((event) => events.push(event));
    const schedule = mounted.orchestrator.schedules.create({
      title: "Veille du matin",
      prompt: "Releve les nouveautes du projet",
      agentType: "claude",
      timing: { kind: "daily", time: "08:00" },
    });
    await mounted.orchestrator.schedules.runNow(schedule.id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const told = events.filter((event) => event.type === "schedule.run_recorded");
    expect(told.length).toBe(1);
    const run = (told[0] as { payload: ScheduleRun }).payload;
    expect(run.scheduleId).toBe(schedule.id);
    expect(run.status).toBe("completed");
  });
});

describe("what holds the sends back", () => {
  test("the setting off sends nothing, and so does no subscription left", async () => {
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: false, withSubscription: true });
    const first = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Quiet one",
      prompt: "fail please",
    });
    await first.turnPromise;
    expect(events.length).toBe(0);

    // The setting on, but the subscriptions were forgotten (the owner turned push off once): still nothing.
    mounted.db.updateSettings({ pushNotificationsEnabled: true });
    expect(mounted.db.forgetAllPushSubscriptions()).toBe(1);
    const second = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Quiet two",
      prompt: "fail please",
    });
    await second.turnPromise;
    expect(events.length).toBe(0);

    // Positive control: with one subscription alive, the same event is told.
    insertSubscription(mounted.db);
    const third = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Heard one",
      prompt: "fail please",
    });
    await third.turnPromise;
    expect(events.length).toBe(1);
    expect(events[0]?.sessionId).toBe(third.session.id);
  });

  test("a subagent that ends names its mother, never itself", async () => {
    const { sender, events } = recordingSender();
    const mounted = await rig({ sender, pushOn: true, withSubscription: true });
    const mother = mounted.db.createSession({
      projectId: null,
      projectName: "Tests",
      agentType: "claude",
      cwd: mounted.folder,
      title: "The mother session",
      status: "idle",
      origin: "managed",
    });
    const child = mounted.db.createSession({
      projectId: null,
      projectName: "Tests",
      agentType: "claude",
      cwd: mounted.folder,
      title: "a subagent the mother launched",
      status: "idle",
      origin: "managed",
      nativeSessionId: "native-child",
      parentNativeId: "native-mother",
      parentSessionId: mother.id,
      subagentType: "explorer",
    });
    const turn = mounted.orchestrator.sendMessageToSession(child.id, "fail please");
    await turn.turnPromise;
    expect(mounted.db.getSession(child.id)?.status).toBe("error");
    expect(events.length).toBe(1);
    expect(events[0]?.type).toBe("turn_ended");
    expect(events[0]?.sessionId).toBe(mother.id);
    expect(events[0]?.title).toBe("The mother session");
    expect(JSON.stringify(events[0])).not.toContain(child.id);
  });
});
