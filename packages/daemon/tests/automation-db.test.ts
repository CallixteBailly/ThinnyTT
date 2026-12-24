import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HookRecord } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";

const START = Date.parse("2026-12-17T06:00:00Z");
const HOUR = 60 * 60_000;
const at = new Date(START).toISOString();
const hook: HookRecord = {
  id: "fixture-hook",
  name: "Fixture hook",
  enabled: true,
  event: "session.completed",
  conditions: {},
  action: { kind: "note", text: "Recorded." },
  firedCount: 0,
  lastFiredAt: null,
  createdFrom: "fixture",
  createdAt: at,
  updatedAt: at,
};

test("evicted hook occurrences stay reserved through restart and are removed with the hook", () => {
  const dir = mkdtempSync(join(tmpdir(), "thinny-hook-history-"));
  const path = join(dir, "daemon.sqlite");
  let db = new ThinnyDatabase(path);
  try {
    db.automations.saveHook(hook);
    const ids = Array.from({ length: 60 }, (_, index) =>
      db.automations.reserve(hook, `occurrence-${index}`, null, START + index * 2 * HOUR),
    );
    const reserved = ids.filter((id) => id !== null);
    expect(reserved).toHaveLength(60);
    expect(db.automations.fires(hook.id).map(({ id }) => id)).toEqual(reserved.slice(10).reverse());
    db.close();

    db = new ThinnyDatabase(path);
    const later = START + 121 * HOUR;
    expect(db.automations.reserve(hook, "occurrence-0", null, later)).toBeNull();
    expect(db.automations.hook(hook.id)?.firedCount).toBe(60);
    expect(db.automations.reserve(hook, "fresh", null, later)).toBeTruthy();
    expect(db.automations.fires(hook.id)).toHaveLength(50);
    db.automations.deleteHook(hook.id);
    expect(db.automations.fires(hook.id)).toEqual([]);
    db.automations.saveHook(hook);
    expect(db.automations.reserve(hook, "occurrence-0", null, later)).toBeTruthy();
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reopening a legacy database migrates the retained keys and their rate-limit timestamps", () => {
  const dir = mkdtempSync(join(tmpdir(), "thinny-hook-migration-"));
  const path = join(dir, "daemon.sqlite");
  let db = new ThinnyDatabase(path);
  try {
    db.automations.saveHook(hook);
    for (let index = 0; index < 20; index++) {
      expect(db.automations.reserve(hook, `legacy-${index}`, null, START + Math.floor(index / 6) * HOUR)).toBeTruthy();
    }
    db.close();

    const legacy = new Database(path);
    try {
      legacy.exec("DROP TABLE hook_occurrences");
    } finally {
      legacy.close();
    }

    db = new ThinnyDatabase(path);
    expect(db.automations.fires(hook.id)).toHaveLength(20);
    const last = START + 3 * HOUR;
    expect(db.automations.reserve(hook, "capped", null, last + 1)).toBeNull();
    expect(db.automations.reserve(hook, "legacy-0", null, START + 24 * HOUR)).toBeNull();
    for (const key of ["capped", "a", "b", "c", "d", "e"]) {
      expect(db.automations.reserve(hook, key, null, START + 24 * HOUR)).toBeTruthy();
    }
    expect(db.automations.reserve(hook, "hourly-capped", null, START + 24 * HOUR)).toBeNull();
    expect(db.automations.hook(hook.id)?.firedCount).toBe(26);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("hook changes notify after commit and a failed reservation keeps its key available", () => {
  const dir = mkdtempSync(join(tmpdir(), "thinny-hook-events-"));
  const path = join(dir, "daemon.sqlite");
  const db = new ThinnyDatabase(path);
  const observer = new Database(path);
  const changes: Array<[string, boolean | null]> = [];
  db.automations.onHooksChanged = (id) => {
    const row = observer.query<{ outcome: string }, [string]>(
      "SELECT outcome FROM hook_fires WHERE hook_id = ?",
    ).get(id);
    changes.push([id, row ? JSON.parse(row.outcome).ok : null]);
    throw new Error("Synthetic listener failure");
  };
  try {
    expect(db.automations.saveHook(hook)).toBe(hook);
    const updated = db.automations.saveHook({ ...hook, name: "Updated" });
    observer.exec(`CREATE TRIGGER reject_hook_fire BEFORE INSERT ON hook_fires
      BEGIN SELECT RAISE(ABORT, 'fixture rejects the insert'); END;`);
    expect(() => db.automations.reserve(updated, "same-key", null, START)).toThrow("fixture rejects the insert");
    expect(changes).toEqual([[hook.id, null], [hook.id, null]]);
    observer.exec("DROP TRIGGER reject_hook_fire");

    const id = db.automations.reserve(updated, "same-key", null, START);
    expect(id).toBeTruthy();
    expect(db.automations.reserve(updated, "same-key", null, START)).toBeNull();
    db.automations.finish(id!, { kind: "note", ok: true });
    db.automations.finish("unknown", { kind: "note", ok: true });
    expect(db.automations.deleteHook(hook.id)?.name).toBe("Updated");
    expect(changes).toEqual([[hook.id, null], [hook.id, null], [hook.id, false], [hook.id, true], [hook.id, null]]);
  } finally {
    observer.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
