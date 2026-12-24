import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerEvent } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";
import { ScheduleRunner, type ScheduleDelivery } from "../src/schedule";
import type { AwakeReading } from "../src/machine-awake";

const BASE = { title: "Recap of the mail", prompt: "Recap my inbox", agentType: "claude", cwd: "/tmp/schedule-demo" };
const TIMING = { kind: "every", everyMinutes: 30 } as const;

/** A runner whose Mac answers what the test says, with its clock and what it delivered. */
function rig(start: string, gate: () => Promise<AwakeReading>, db = new ThinnyDatabase(":memory:")) {
  let clock = Date.parse(start);
  const delivered: string[] = [];
  const runner = new ScheduleRunner({
    db,
    now: () => new Date(clock),
    // The old behavior of the gate: every agent of the daemon may run a task.
    unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
    emit: (event: ServerEvent) => void event,
    deliver: async (schedule) => {
      delivered.push(schedule.id);
      return { sessionId: "session-1" } satisfies ScheduleDelivery;
    },
    mayStart: gate,
  });
  return {
    db,
    runner,
    delivered,
    at(time: string) {
      clock = Date.parse(time);
    },
  };
}

const HELD: AwakeReading = { ok: false, reason: "closed-on-battery" };
const FREE: AwakeReading = { ok: true, reason: null };

describe("The scheduler waits for a Mac that is awake for good", () => {
  test("a due schedule waits while the Mac only wakes for a moment, then runs once", async () => {
    let answer = HELD;
    const { db, runner, delivered, at } = rig("2026-12-17T06:00:00.000Z", async () => answer);
    const schedule = runner.create({ ...BASE, timing: TIMING, target: "new" });
    expect(schedule.nextRunAt).toBe("2026-12-17T06:30:00.000Z");

    // 07:26 in Paris: due, and the Mac closed on its battery only wakes for a moment.
    at("2026-12-17T06:35:00.000Z");
    expect(await runner.tick()).toBe(0);
    at("2026-12-17T06:50:00.000Z");
    expect(await runner.tick()).toBe(0);
    expect(db.listScheduleRuns(schedule.id)).toEqual([]);
    expect(delivered).toEqual([]);
    expect(db.getSchedule(schedule.id)).toMatchObject({ runCount: 0, nextRunAt: "2026-12-17T06:30:00.000Z" });

    // He opens the Mac: the run starts, planned at the time it was due for.
    answer = FREE;
    at("2026-12-17T06:52:00.000Z");
    expect(await runner.tick()).toBe(1);
    expect(await runner.tick()).toBe(0);
    expect(delivered).toEqual([schedule.id]);
    expect(db.listScheduleRuns(schedule.id)[0]).toMatchObject({
      status: "completed",
      scheduledFor: "2026-12-17T06:30:00.000Z",
    });
    expect(db.getSchedule(schedule.id)).toMatchObject({ runCount: 1, nextRunAt: "2026-12-17T07:00:00.000Z" });
  });

  test("a schedule the sleep held past the hour is noted missed, never run", async () => {
    const { db, runner, delivered, at } = rig("2026-12-17T06:00:00.000Z", async () => HELD);
    const schedule = runner.create({ ...BASE, timing: TIMING, target: "new" });
    at("2026-12-17T06:40:00.000Z");
    expect(await runner.tick()).toBe(0);
    // He only opens the Mac in the evening.
    at("2026-12-17T18:55:00.000Z");
    expect(await runner.tick()).toBe(0);
    expect(delivered).toEqual([]);
    expect(db.listScheduleRuns(schedule.id)[0]).toMatchObject({ status: "skipped", reason: "missed" });
    expect(db.listScheduleRuns(schedule.id)[0]?.error).toBe(
      "Missed while the Mac was closed on its battery: planned for 2026-12-17T06:30:00.000Z.",
    );
    expect(db.getSchedule(schedule.id)?.runCount).toBe(0);
  });

  test("a run asked by hand starts whatever the Mac says", async () => {
    const { runner, delivered } = rig("2026-12-17T06:00:00.000Z", async () => HELD);
    const schedule = runner.create({ ...BASE, timing: TIMING, target: "new" });
    expect(await runner.runNow(schedule.id)).toMatchObject({ status: "completed", sessionId: "session-1" });
    expect(delivered).toEqual([schedule.id]);
  });

  test("an occurrence missed while ThinnyTT was closed keeps its first words", async () => {
    const { db, runner, at } = rig("2026-12-17T06:00:00.000Z", async () => FREE);
    const schedule = runner.create({ ...BASE, timing: TIMING, target: "new" });
    // The daemon was closed from before the time came until long after it: no check ever held the run.
    at("2026-12-17T18:55:00.000Z");
    expect(await runner.tick()).toBe(0);
    expect(db.listScheduleRuns(schedule.id)[0]?.error).toBe(
      "Missed while ThinnyTT was closed: planned for 2026-12-17T06:30:00.000Z.",
    );
  });

  test("a missed occurrence stays skipped across two database reopens", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-schedule-restart-"));
    const path = join(dir, "daemon.sqlite");
    let db = new ThinnyDatabase(path);
    try {
      const first = rig("2026-12-17T06:00:00Z", async () => FREE, db);
      const schedule = first.runner.create({
        ...BASE, target: "new", timing: { kind: "once", at: "2026-12-17T06:30:00Z" },
      });
      db.close();

      db = new ThinnyDatabase(path);
      const resumed = rig("2026-12-17T18:55:00Z", async () => FREE, db);
      expect(await resumed.runner.tick()).toBe(0);
      expect(resumed.delivered).toEqual([]);
      const skipped = db.listScheduleRuns(schedule.id);
      expect(skipped).toEqual([expect.objectContaining({ status: "skipped", reason: "missed", scheduledFor: "2026-12-17T06:30:00.000Z" })]);
      db.close();

      db = new ThinnyDatabase(path);
      const restarted = rig("2026-12-18T18:55:00Z", async () => FREE, db);
      expect(await restarted.runner.tick()).toBe(0);
      expect(restarted.delivered).toEqual([]);
      expect(db.listScheduleRuns(schedule.id)).toEqual(skipped);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a host that cannot say holds nothing", async () => {
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-17T06:00:00.000Z");
    const runner = new ScheduleRunner({
      db,
      now: () => new Date(clock),
      // The old behavior of the gate: every agent of the daemon may run a task.
      unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
      emit: (event: ServerEvent) => void event,
      deliver: async () => ({ sessionId: "session-1" } satisfies ScheduleDelivery),
    });
    const schedule = runner.create({ ...BASE, timing: TIMING, target: "new" });
    clock = Date.parse("2026-12-17T06:31:00.000Z");
    expect(await runner.tick()).toBe(1);
    expect(db.getSchedule(schedule.id)?.runCount).toBe(1);
  });
});
