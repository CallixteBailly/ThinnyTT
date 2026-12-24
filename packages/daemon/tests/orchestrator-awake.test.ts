import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import type { PowerState } from "../src/machine-awake";

class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Runnable unattended, so the tasks of these tests may run it. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };
  public readonly prompts: string[] = [];

  constructor(agentType: AgentType) {
    this.agentType = agentType;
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
    this.prompts.push(opts.prompt);
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: true,
        nativeSessionId: `${this.agentType}-awake`,
        outputText: "Recap sent",
        summary: "Recap sent",
      }),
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

describe("A scheduled task of the daemon waits for a Mac that is awake for good", () => {
  test("held while the Mac only wakes for a moment, started at the first wake that lasts", async () => {
    const start = Date.parse("2026-12-17T06:20:00.000Z");
    let clock = start;
    let power: PowerState = { lidClosed: true, onBattery: true };
    const claude = new ScriptedAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      now: () => clock,
      powerProbe: async () => power,
      adapters: {
        claude,
        zcode: new ScriptedAdapter("zcode"),
        hermes: new ScriptedAdapter("hermes"),
      },
    });
    await orchestrator.init();
    const folder = mkdtempSync(join(tmpdir(), "thinny-awake-"));
    const schedule = orchestrator.schedules.create({
      title: "Recap of the mail",
      prompt: "Recap my inbox",
      agentType: "claude",
      cwd: folder,
      timing: { kind: "once", at: new Date(start + 60_000).toISOString() },
    });

    // 07:27 in Paris: the time came, and the Mac closed on its battery wakes for 45 seconds.
    clock = start + 87_000;
    orchestrator.awake.beat();
    expect(await orchestrator.schedules.tick()).toBe(0);
    // Still closed on its battery an hour later: nothing starts and nothing is written as a run.
    clock = start + 40 * 60_000;
    orchestrator.awake.beat();
    expect(await orchestrator.schedules.tick()).toBe(0);
    expect(db.listScheduleRuns(schedule.id)).toEqual([]);
    expect(claude.prompts).toEqual([]);

    // He opens the Mac on its charger: two minutes later the run starts, once.
    power = { lidClosed: false, onBattery: false };
    while (clock < start + 42 * 60_000 + 15_000) {
      clock += 15_000;
      orchestrator.awake.beat();
    }
    expect(await orchestrator.schedules.tick()).toBe(1);
    expect(await orchestrator.schedules.tick()).toBe(0);
    expect(claude.prompts.length).toBe(1);
    expect(claude.prompts[0]).toContain("Recap my inbox");
    expect(db.listScheduleRuns(schedule.id)[0]).toMatchObject({ status: "completed" });
  });
});
