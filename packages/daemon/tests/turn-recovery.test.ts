import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type SessionFailureKind } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnCallbacks, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import {
  buildRecoveryOrder,
  classifyFailure,
  FAILURE_TEXT,
  parseQuotaReset,
  readFailure,
  RECOVERY_PROMISE,
  RECOVERY_SOON_MS,
  recoveryPlan,
} from "../src/turn-recovery";

const T0 = Date.parse("2026-12-17T05:00:00.000Z");

class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Runnable unattended, so the tasks of these tests may run it. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };
  public readonly prompts: string[] = [];
  public callbacks: TurnCallbacks | undefined;
  private readonly handler: (opts: StartTurnOptions, callIndex: number) => Promise<TurnResult>;

  constructor(agentType: AgentType, handler: (opts: StartTurnOptions, callIndex: number) => Promise<TurnResult>) {
    this.agentType = agentType;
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

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const index = this.prompts.length;
    this.prompts.push(opts.prompt);
    this.callbacks = opts.callbacks;
    return { handle: { cancel: async () => undefined }, resultPromise: this.handler(opts, index) };
  }
}

const OK: TurnResult = { ok: true, nativeSessionId: "c-1", outputText: "Done", summary: "Done" };
const OFFLINE: TurnResult = {
  ok: false,
  nativeSessionId: "c-1",
  outputText: "",
  summary: "Error: Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai",
  error: "Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai",
};

let orchestrator: ThinnyOrchestrator | null = null;

/** The folders the sessions of the tests work in, removed once each test is done. */
const folders: string[] = [];

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const POWER = { lidClosed: false, onBattery: false };
/** The limit of the plan, as ZCode writes it: the hour is that of the clock of the provider. */
const LIMIT: TurnResult = {
  ...OFFLINE,
  error: "[1308][Usage limit reached for 5 hour. Your limit will reset at 2026-12-17 13:54:56][2026121613]",
};
/** The hour the limit comes back on the clock of the Mac. */
const LIMIT_BACK_AT = Date.parse("2026-12-17T05:54:56.000Z");

/** A daemon whose Mac is awake and open, on the charger, with its clock in the hand of the test. */
function build(claude: AgentAdapter, db: ThinnyDatabase, clock: () => number, options: { turnIdleTimeoutMs?: number } = {}) {
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    now: clock,
    powerProbe: async () => POWER,
    ...(options.turnIdleTimeoutMs === undefined ? {} : { turnIdleTimeoutMs: options.turnIdleTimeoutMs }),
    adapters: {
      claude,
      zcode: new ScriptedAdapter("zcode", async () => OK),
      hermes: new ScriptedAdapter("hermes", async () => OK),
    },
  });
  return orchestrator;
}

/** The notes the daemon leaves in the transcript of a session. */
function notes(db: ThinnyDatabase, sessionId: string): string[] {
  return db
    .listMessages(sessionId)
    .filter((message) => message.role === "system")
    .map((message) => message.content);
}

/** A daemon on a base that is already there: one the previous daemon left, for instance. */
async function daemonOn(db: ThinnyDatabase, claude: AgentAdapter, options: { turnIdleTimeoutMs?: number } = {}) {
  let clock = T0;
  orchestrator = build(claude, db, () => clock, options);
  await orchestrator.init();
  const orch = orchestrator;
  const folder = mkdtempSync(join(tmpdir(), "thinny-recovery-"));
  folders.push(folder);
  return {
    orch,
    db,
    folder,
    /** The Mac stays awake until this instant: its beats come in turn. */
    async awakeUntil(instant: number) {
      for (let at = clock + 15_000; at <= instant; at += 15_000) {
        clock = at;
        orch.awake.beat();
      }
      clock = instant;
      orch.awake.beat();
    },
    /** The Mac sleeps, then wakes at this instant. */
    sleepUntil(instant: number) {
      clock = instant;
      orch.awake.beat();
    },
    notes: (sessionId: string) => notes(db, sessionId),
  };
}

/** A daemon on an empty base. */
function daemon(claude: AgentAdapter, options: { turnIdleTimeoutMs?: number } = {}) {
  return daemonOn(new ThinnyDatabase(":memory:"), claude, options);
}

/** An agent that says nothing until the test ends its turn. */
function quietAdapter(): { adapter: ScriptedAdapter; settle: (result: TurnResult) => void } {
  let settle: ((result: TurnResult) => void) | null = null;
  const adapter = new ScriptedAdapter(
    "claude",
    () =>
      new Promise<TurnResult>((resolve) => {
        settle = resolve;
      }),
  );
  return { adapter, settle: (result) => settle?.(result) };
}

describe("The cause of a turn that ended before its work was done", () => {
  test("read from the words of the error, as the agents, the models and ThinnyTT write them", () => {
    const quiet = { silent: false, sleptDuringTurn: false };
    expect(classifyFailure({ ...quiet, error: "Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai" })).toEqual({
      kind: "network",
      resetAt: null,
    });
    expect(classifyFailure({ ...quiet, error: "API Error: Unable to connect to API (ConnectionRefused)" })).toEqual({
      kind: "network",
      resetAt: null,
    });
    expect(classifyFailure({ ...quiet, error: "project_token_network_error" })).toMatchObject({ kind: "network" });
    expect(classifyFailure({ ...quiet, error: "Model stream stalled: no event received for 600000ms." })).toEqual({
      kind: "model",
      resetAt: null,
    });
    expect(classifyFailure({ ...quiet, error: "ZCode Protocol client connection closed" })).toMatchObject({
      kind: "protocol",
    });
    expect(classifyFailure({ ...quiet, error: "Build crashed" })).toEqual({ kind: "other", resetAt: null });
    expect(classifyFailure({ ...quiet, error: "" })).toEqual({ kind: "other", resetAt: null });
  });

  test("the limit of the plan, with the moment it comes back on the clock of the Mac", () => {
    const error = "[1308][Usage limit reached for 5 hour. Your limit will reset at 2026-12-17 13:54:56][2026121613]";
    // The provider writes the hour of its own clock, eight hours ahead of Paris in December.
    expect(parseQuotaReset(error)).toBe(Date.parse("2026-12-17T05:54:56.000Z"));
    expect(classifyFailure({ error, silent: false, sleptDuringTurn: false })).toEqual({
      kind: "quota",
      resetAt: Date.parse("2026-12-17T05:54:56.000Z"),
    });
    expect(parseQuotaReset("[1308][Usage limit reached for 5 hour.]")).toBeNull();
  });

  test("a silent turn the Mac slept through was cut by the sleep, not by the agent", () => {
    expect(classifyFailure({ error: "", silent: true, sleptDuringTurn: true })).toMatchObject({ kind: "sleep" });
    expect(classifyFailure({ error: "", silent: true, sleptDuringTurn: false })).toMatchObject({ kind: "silent" });
    expect(
      classifyFailure({
        error: "The agent wrote nothing for 15 min and the turn was cancelled. Use Retry to run it again.",
        silent: false,
        sleptDuringTurn: true,
      }),
    ).toMatchObject({ kind: "sleep" });
    expect(
      classifyFailure({
        error: "Interrupted: ThinnyTT restarted while the agent was working",
        silent: false,
        sleptDuringTurn: false,
      }),
    ).toMatchObject({ kind: "restart" });
  });
});

describe("Whether the daemon runs a turn again", () => {
  const base = { scheduled: false, mission: false, alreadyRetried: false, enabled: true, now: T0 };

  test("a cause that can pass is waited for; one that cannot leaves the order to the owner", () => {
    expect(recoveryPlan({ ...base, reading: { kind: "network", resetAt: null } })).toEqual({
      when: "awake",
      at: null,
      kind: "network",
    });
    expect(recoveryPlan({ ...base, reading: { kind: "sleep", resetAt: null } })).toMatchObject({ when: "awake" });
    expect(recoveryPlan({ ...base, reading: { kind: "silent", resetAt: null } })).toEqual({
      when: "soon",
      at: T0 + RECOVERY_SOON_MS,
      kind: "silent",
    });
    expect(recoveryPlan({ ...base, reading: { kind: "other", resetAt: null } })).toBeNull();
  });

  test("the limit is waited for a minute after it resets, never beyond a working day", () => {
    const reading = { kind: "quota" as const, resetAt: T0 + 3_600_000 };
    expect(recoveryPlan({ ...base, reading })).toEqual({ when: "reset", at: T0 + 3_660_000, kind: "quota" });
    expect(recoveryPlan({ ...base, reading: { ...reading, resetAt: T0 + 12 * 3_600_000 } })).toBeNull();
    expect(recoveryPlan({ ...base, reading: { ...reading, resetAt: null } })).toBeNull();
  });

  test("never twice for one order, nor for a scheduled task, a mission, or when the owner switched it off", () => {
    const reading = { kind: "network" as const, resetAt: null };
    expect(recoveryPlan({ ...base, reading, alreadyRetried: true })).toBeNull();
    expect(recoveryPlan({ ...base, reading, scheduled: true })).toBeNull();
    expect(recoveryPlan({ ...base, reading, mission: true })).toBeNull();
    expect(recoveryPlan({ ...base, reading, enabled: false })).toBeNull();
  });

  test("the order run again says why it comes back and that the earlier work stands", () => {
    const prompt = buildRecoveryOrder("  Add the search bar  ", "network");
    expect(prompt.startsWith(`[ThinnyTT: this order is run again because ${FAILURE_TEXT.network}.`)).toBe(true);
    expect(prompt).toContain("do not");
    expect(prompt.endsWith("\n\nAdd the search bar")).toBe(true);
  });
});

describe("The daemon runs a turn again by itself", () => {
  test("an order cut by the network waits for a wake that lasts, then runs once", async () => {
    let down = true;
    const claude = new ScriptedAdapter("claude", async () => (down ? OFFLINE : OK));
    const rig = await daemon(claude);
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "Add the search bar",
    });
    await turnPromise!;
    expect(rig.db.getSession(session.id)?.status).toBe("error");
    // The cause and the promise are kept on the session: the console says them in the words of its reader.
    expect(rig.db.getSession(session.id)?.diagnosis).toEqual({ kind: "network", resetAt: null, retry: "awake" });
    expect(rig.notes(session.id)).toContain(
      `Turn cut: ${FAILURE_TEXT.network}. ThinnyTT will run the order again by itself once the Mac is awake for good.`,
    );

    // The Mac woke a moment ago: nothing yet.
    expect(await rig.orch.settleRecoveries()).toBe(0);
    await rig.awakeUntil(T0 + 3 * 60_000);
    down = false;
    expect(await rig.orch.settleRecoveries()).toBe(1);
    expect(await rig.orch.settleRecoveries()).toBe(0);
    expect(claude.prompts.length).toBe(2);
    expect(claude.prompts[1]).toContain("this order is run again because the network failed");
    expect(claude.prompts[1]).toContain("Add the search bar");
    expect(rig.notes(session.id)).toContain(`Order run again by ThinnyTT: ${FAILURE_TEXT.network}.`);
    await Bun.sleep(20);
    expect(rig.db.getSession(session.id)?.status).toBe("completed");
    // The cause leaves with the error.
    expect(rig.db.getSession(session.id)?.diagnosis).toBeNull();
  });

  test("the daemon runs an order again once, never twice", async () => {
    const claude = new ScriptedAdapter("claude", async () => OFFLINE);
    const rig = await daemon(claude);
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "Add the search bar",
    });
    await turnPromise!;
    await rig.awakeUntil(T0 + 3 * 60_000);
    expect(await rig.orch.settleRecoveries()).toBe(1);
    await Bun.sleep(20);
    expect(claude.prompts.length).toBe(2);
    // The network is still down: the order waits for its owner, and the transcript does not promise a third try.
    expect(rig.db.getSession(session.id)?.status).toBe("error");
    expect(rig.db.getSession(session.id)?.diagnosis).toEqual({ kind: "network", resetAt: null, retry: null });
    expect(await rig.orch.settleRecoveries()).toBe(0);
    expect(rig.notes(session.id).filter((note) => note.startsWith("Turn cut:")).length).toBe(1);
  });

  test("an order silent while the Mac slept is run again at the wake that lasts", async () => {
    const quiet = quietAdapter();
    const rig = await daemon(quiet.adapter, { turnIdleTimeoutMs: 120 });
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "Write the migration",
    });
    // He closes the Mac: the heartbeat sees the sleep two hours later.
    rig.sleepUntil(T0 + 2 * 3_600_000);
    await Bun.sleep(400);
    expect(rig.db.getSession(session.id)?.status).toBe("error");
    quiet.settle({ ok: false, nativeSessionId: null, outputText: "", summary: "Cancelled", cancelled: true });
    await turnPromise;
    expect(rig.notes(session.id)).toContain(
      `Turn cut: ${FAILURE_TEXT.sleep}. ThinnyTT will run the order again by itself once the Mac is awake for good.`,
    );
    expect(await rig.orch.settleRecoveries()).toBe(0);

    // He opens the Mac in the evening: two minutes later the order runs again.
    await rig.awakeUntil(T0 + 15 * 3_600_000);
    expect(quiet.adapter.prompts.length).toBe(1);
    expect(await rig.orch.settleRecoveries()).toBe(1);
    expect(quiet.adapter.prompts.length).toBe(2);
    expect(quiet.adapter.prompts[1]).toContain("this order is run again because the Mac went to sleep");
  });

  test("a turn its owner cancelled is never run again", async () => {
    const quiet = quietAdapter();
    const rig = await daemon(quiet.adapter);
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "A long order",
    });
    await rig.orch.cancelSession(session.id);
    quiet.settle({ ok: false, nativeSessionId: null, outputText: "", summary: "Cancelled", cancelled: true });
    await turnPromise;
    await rig.awakeUntil(T0 + 3 * 60_000);
    expect(await rig.orch.settleRecoveries()).toBe(0);
    expect(quiet.adapter.prompts.length).toBe(1);
  });

  test("a failure the daemon cannot read waits for its owner", async () => {
    const claude = new ScriptedAdapter("claude", async () => ({ ...OFFLINE, error: "Build crashed", summary: "Build crashed" }));
    const rig = await daemon(claude);
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "Add the search bar",
    });
    await turnPromise!;
    await rig.awakeUntil(T0 + 3 * 60_000);
    expect(await rig.orch.settleRecoveries()).toBe(0);
    expect(claude.prompts.length).toBe(1);
    expect(rig.notes(session.id).some((note) => note.startsWith("Turn cut:"))).toBe(false);
  });

  test("a retry he asks for by hand replaces the one the daemon promised", async () => {
    let down = true;
    const claude = new ScriptedAdapter("claude", async () => (down ? OFFLINE : OK));
    const rig = await daemon(claude);
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "Add the search bar",
    });
    await turnPromise!;
    down = false;
    const retried = rig.orch.retrySession(session.id);
    await retried!.turnPromise!;
    expect(claude.prompts.length).toBe(2);
    await rig.awakeUntil(T0 + 3 * 60_000);
    expect(await rig.orch.settleRecoveries()).toBe(0);
    expect(claude.prompts.length).toBe(2);
  });

  test("a scheduled task is left to its next run", async () => {
    const claude = new ScriptedAdapter("claude", async () => OFFLINE);
    const rig = await daemon(claude);
    const schedule = rig.orch.schedules.create({
      title: "Recap of the mail",
      prompt: "Recap my inbox",
      agentType: "claude",
      cwd: rig.folder,
      timing: { kind: "once", at: new Date(T0 + 60_000).toISOString() },
    });
    await rig.awakeUntil(T0 + 3 * 60_000);
    expect(await rig.orch.schedules.tick()).toBe(1);
    await Bun.sleep(20);
    expect(claude.prompts.length).toBe(1);
    const run = rig.db.listScheduleRuns(schedule.id)[0];
    expect(run?.status).toBe("completed");
    expect(rig.db.getSession(run!.sessionId!)?.status).toBe("error");
    expect(await rig.orch.settleRecoveries()).toBe(0);
    expect(claude.prompts.length).toBe(1);
    expect(rig.notes(run!.sessionId!).some((note) => note.startsWith("Turn cut:"))).toBe(false);
  });

  test("an order stopped by the limit of the plan waits for the hour the limit comes back", async () => {
    let down = true;
    const claude = new ScriptedAdapter("claude", async () => (down ? LIMIT : OK));
    const rig = await daemon(claude);
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "Add the search bar",
    });
    await turnPromise!;
    expect(rig.notes(session.id)).toContain(
      `Turn cut: ${FAILURE_TEXT.quota}. ${RECOVERY_PROMISE.reset}`,
    );
    expect(rig.db.getSession(session.id)?.diagnosis).toEqual({ kind: "quota", resetAt: LIMIT_BACK_AT, retry: "reset" });

    // Awake for a quarter of an hour, the limit is not back yet: nothing.
    await rig.awakeUntil(T0 + 15 * 60_000);
    expect(await rig.orch.settleRecoveries()).toBe(0);
    // The provider writes 13:54:56 on its clock, eight hours ahead of Paris: a minute later it is back.
    await rig.awakeUntil(LIMIT_BACK_AT + 60_000);
    down = false;
    expect(await rig.orch.settleRecoveries()).toBe(1);
    expect(claude.prompts[1]).toContain("this order is run again because the usage limit of the plan was reached");
  });

  test("a daemon that was restarted while an order ran runs the order again, once the Mac is awake for good", async () => {
    const db = new ThinnyDatabase(":memory:");
    const folder = mkdtempSync(join(tmpdir(), "thinny-recovery-"));
    folders.push(folder);
    // The previous daemon died while this session was working: nothing runs behind it any more.
    const stranded = db.createSession({
      projectId: null,
      projectName: "No project",
      agentType: "claude",
      cwd: folder,
      title: "Add the search bar",
      status: "running",
      origin: "managed",
      lastSummary: "Running: Add the search bar",
    });
    db.addMessage({ sessionId: stranded.id, role: "user", content: "Add the search bar" });
    const claude = new ScriptedAdapter("claude", async () => OK);
    const rig = await daemonOn(db, claude);
    expect(rig.db.getSession(stranded.id)?.status).toBe("error");
    expect(rig.notes(stranded.id)).toContain(`Turn cut: ${FAILURE_TEXT.restart}. ${RECOVERY_PROMISE.soon}`);
    // The promise says what comes next: the advice to send the order again would contradict it.
    expect(rig.notes(stranded.id).join(" ")).not.toContain("Send the order again");

    // Right after its start the Mac has not been awake for long enough.
    expect(await rig.orch.settleRecoveries()).toBe(0);
    await rig.awakeUntil(T0 + 3 * 60_000);
    expect(await rig.orch.settleRecoveries()).toBe(1);
    expect(claude.prompts[0]).toContain("this order is run again because ThinnyTT was restarted");
    expect(claude.prompts[0]).toContain("Add the search bar");
    // The transcript keeps the order as he gave it: the turn run again stores it again, bare.
    expect(rig.db.listMessages(stranded.id).filter((message) => message.role === "user")).toEqual([
      expect.objectContaining({ content: "Add the search bar" }),
      expect.objectContaining({ content: "Add the search bar" }),
    ]);
    await Bun.sleep(20);
    expect(rig.db.getSession(stranded.id)?.status).toBe("completed");
  });

  test("a session of a scheduled task left running by the previous daemon waits for its next run", async () => {
    const claude = new ScriptedAdapter("claude", async () => OFFLINE);
    const baseFolder = mkdtempSync(join(tmpdir(), "thinny-recovery-"));
    folders.push(baseFolder);
    const base = join(baseFolder, "base.sqlite");
    const rig = await daemonOn(new ThinnyDatabase(base), claude);
    const schedule = rig.orch.schedules.create({
      title: "Recap of the mail",
      prompt: "Recap my inbox",
      agentType: "claude",
      cwd: rig.folder,
      timing: { kind: "every", everyMinutes: 24 * 60 },
    });
    const run = await rig.orch.schedules.runNow(schedule.id);
    const sessionId = run && "sessionId" in run ? run.sessionId : null;
    expect(sessionId).not.toBeNull();
    // The daemon died the next morning while the task ran.
    rig.db.updateSession(sessionId!, { status: "running", lastSummary: "Running: Recap my inbox" });
    await rig.orch.shutdown();
    orchestrator = null;

    const second = new ScriptedAdapter("claude", async () => OK);
    const again = await daemonOn(new ThinnyDatabase(base), second);
    expect(again.db.getSession(sessionId!)?.status).toBe("error");
    expect(again.notes(sessionId!).some((note) => note.startsWith("Turn cut:"))).toBe(false);
    await again.awakeUntil(T0 + 3 * 60_000);
    expect(await again.orch.settleRecoveries()).toBe(0);
    expect(second.prompts.length).toBe(0);
  });

  test("a step of a mission is left to the mission, which retries its steps itself", async () => {
    const claude = new ScriptedAdapter("claude", async () => OFFLINE);
    const rig = await daemon(claude);
    const session = rig.db.createSession({
      projectId: null,
      projectName: "No project",
      agentType: "claude",
      cwd: rig.folder,
      title: "Add the search bar",
      origin: "managed",
      missionId: "mission-1",
    });
    await rig.orch.sendMessageToSession(session.id, "Add the search bar").turnPromise;
    expect(rig.db.getSession(session.id)?.status).toBe("error");
    await rig.awakeUntil(T0 + 3 * 60_000);
    expect(await rig.orch.settleRecoveries()).toBe(0);
    expect(claude.prompts.length).toBe(1);
    expect(rig.notes(session.id).some((note) => note.startsWith("Turn cut:"))).toBe(false);
  });

  test("when he switches the setting off, a cut order waits for him", async () => {
    const claude = new ScriptedAdapter("claude", async () => OFFLINE);
    const rig = await daemon(claude);
    expect(rig.db.getSettings().autoRetryFailedTurns).toBe(true);
    rig.db.updateSettings({ autoRetryFailedTurns: false });
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "Add the search bar",
    });
    await turnPromise!;
    // Nothing is promised, but the cause is still said.
    expect(rig.db.getSession(session.id)?.diagnosis).toEqual({ kind: "network", resetAt: null, retry: null });
    await rig.awakeUntil(T0 + 3 * 60_000);
    expect(await rig.orch.settleRecoveries()).toBe(0);
    expect(claude.prompts.length).toBe(1);
    expect(rig.notes(session.id).some((note) => note.startsWith("Turn cut:"))).toBe(false);
  });

  test("at its start, the daemon reads the cause of the sessions already in error, without moving them", async () => {
    const baseFolder = mkdtempSync(join(tmpdir(), "thinny-recovery-"));
    folders.push(baseFolder);
    const db = new ThinnyDatabase(join(baseFolder, "base.sqlite"));
    const folder = mkdtempSync(join(tmpdir(), "thinny-recovery-"));
    folders.push(folder);
    // A session that failed three days ago, as ZCode left it.
    const when = "2026-12-14T15:05:07.607Z";
    const make = (title: string, lastSummary: string) =>
      db.createSession({
        projectId: null,
        projectName: "No project",
        agentType: "zcode",
        cwd: folder,
        title,
        status: "error",
        origin: "discovered",
        lastSummary,
        createdAt: when,
        updatedAt: when,
      });
    const limited = make("Night", "Error: [1308][Usage limit reached for 5 hour. Your limit will reset at 2026-12-15 00:42:49]");
    const unreadable = make("Crash", "Error: Build crashed");
    const claude = new ScriptedAdapter("claude", async () => OK);
    await daemonOn(db, claude);
    // The hour is that of the clock of the provider, eight hours ahead of UTC.
    expect(db.getSession(limited.id)).toMatchObject({
      diagnosis: { kind: "quota", resetAt: Date.parse("2026-12-14T16:42:49.000Z"), retry: null },
      updatedAt: when,
      lastActivityAt: when,
    });
    expect(db.getSession(unreadable.id)?.diagnosis).toBeNull();
    // No promise was made: nothing runs.
    await Bun.sleep(20);
    expect(claude.prompts.length).toBe(0);
  });

  test("a promise the previous daemon made is kept by the next one", async () => {
    const baseFolder = mkdtempSync(join(tmpdir(), "thinny-recovery-"));
    folders.push(baseFolder);
    const base = join(baseFolder, "base.sqlite");
    let down = true;
    const claude = new ScriptedAdapter("claude", async () => (down ? OFFLINE : OK));
    const rig = await daemonOn(new ThinnyDatabase(base), claude);
    const { session, turnPromise } = await rig.orch.createSession({
      cwd: rig.folder,
      agentType: "claude",
      prompt: "Add the search bar",
    });
    await turnPromise!;
    expect(rig.db.getSession(session.id)?.diagnosis).toMatchObject({ kind: "network", retry: "awake" });
    await rig.orch.shutdown();
    orchestrator = null;

    // ThinnyTT is launched again that evening; the Mac stays awake this time.
    down = false;
    const second = new ScriptedAdapter("claude", async () => OK);
    const again = await daemonOn(new ThinnyDatabase(base), second);
    expect(again.db.getSession(session.id)?.diagnosis).toMatchObject({ retry: "awake" });
    expect(await again.orch.settleRecoveries()).toBe(0);
    await again.awakeUntil(T0 + 3 * 60_000);
    expect(await again.orch.settleRecoveries()).toBe(1);
    expect(second.prompts[0]).toContain("this order is run again because the network failed");
    await Bun.sleep(20);
    expect(again.db.getSession(session.id)?.status).toBe("completed");
  });

  test("a session run in the app of its agent gets its cause from the words of the agent, and loses it with the error", () => {
    const db = new ThinnyDatabase(":memory:");
    const session = db.upsertDiscoveredSession({
      projectId: null,
      projectName: "No project",
      agentType: "zcode",
      nativeSessionId: "native-1",
      cwd: "/tmp/nowhere",
      title: "In the app",
      status: "error",
      lastSummary: "Error: [1302][Rate limit reached for requests]",
      createdAt: "2026-12-17T05:00:00.000Z",
      updatedAt: "2026-12-17T05:04:00.000Z",
      archivedAt: null,
    });
    expect(session.diagnosis).toEqual({ kind: "quota", resetAt: null, retry: null });
    // The agent finished its work after all.
    const done = db.upsertDiscoveredSession({
      projectId: null,
      projectName: "No project",
      agentType: "zcode",
      nativeSessionId: "native-1",
      cwd: "/tmp/nowhere",
      title: "In the app",
      status: "completed",
      lastSummary: "Done",
      createdAt: "2026-12-17T05:00:00.000Z",
      updatedAt: "2026-12-17T05:10:00.000Z",
      archivedAt: null,
    });
    expect(done.status).toBe("completed");
    expect(done.diagnosis).toBeNull();
  });

  test("the words the agents, the models and the plan really write are all understood", () => {
    const cases: [string, SessionFailureKind][] = [
      ["API Error: Unable to connect to API (ConnectionRefused)", "network"],
      ["Error: Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai", "network"],
      ["Error: Model request failed.", "model"],
      ["Error: ZCode Protocol client connection closed", "protocol"],
      ["Error: Model stream stalled: no event received for 600000ms.", "model"],
      ["Error: [1302][Rate limit reached for requests]", "quota"],
      ["Interrupted: ThinnyTT restarted while the agent was working", "restart"],
      ["Error: The agent wrote nothing for 15 min and the turn was cancelled. Use Retry to run it again.", "silent"],
    ];
    for (const [summary, kind] of cases) expect(readFailure(summary)?.kind).toBe(kind);
    expect(readFailure("Done")).toBeNull();
    expect(readFailure("")).toBeNull();
  });
});
