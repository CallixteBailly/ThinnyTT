import { describe, expect, test } from "bun:test";
import {
  clipPushTitle,
  PUSH_TITLE_MAX,
  type PushEventKind,
  type PushEventPayload,
  type PushEventState,
  type PushTestPayload,
} from "../src/index";

/**
 * The contract of the events the daemon sends as push messages to the paired phones: the wire
 * shape both sides read, so the phone side never restates it. The kinds, the states and the
 * bound of a title live here; the test pins the literals a payload may carry and the one cut a
 * title may take.
 */

describe("the push event contract", () => {
  test("the bound of a title is 80 characters, and a shorter title is kept whole", () => {
    expect(PUSH_TITLE_MAX).toBe(80);
    expect(clipPushTitle("a".repeat(90))).toHaveLength(80);
    expect(clipPushTitle("Nightly sweep")).toBe("Nightly sweep");
  });

  test("a cut never splits a character: one that crosses the bound is dropped whole", () => {
    // 79 plain letters, then one emoji (two code units, one character), then a letter: the old
    // cut on code units left half of the emoji in the payload.
    const title = `${"a".repeat(79)}🏝b`;
    const cut = clipPushTitle(title);
    expect(Array.from(cut)).toHaveLength(80);
    expect(cut.startsWith("a".repeat(79))).toBe(true);
    expect(cut.endsWith("🏝")).toBe(true);
  });

  test("a payload carries the three kinds and the two states, with their ids", () => {
    const payloads: PushEventPayload[] = [
      { type: "turn_ended", sessionId: "s-1", title: "T", state: "completed", at: "2026-01-01T00:00:00.000Z" },
      { type: "waiting", sessionId: "s-1", title: "T", state: "error", at: "2026-01-01T00:00:00.000Z" },
      { type: "schedule_failed", scheduleId: "t-1", title: "T", state: "error", at: "2026-01-01T00:00:00.000Z" },
    ];
    expect(payloads.map((payload) => payload.type)).toEqual(["turn_ended", "waiting", "schedule_failed"]);
    expect(payloads.map((payload) => payload.state)).toEqual(["completed", "error", "error"]);
    // The test the Mac sends is a kind of its own, beside the three the daemon raises.
    const kinds: PushEventKind[] = ["turn_ended", "waiting", "schedule_failed", "test"];
    const states: PushEventState[] = ["completed", "error"];
    expect(kinds).toHaveLength(4);
    expect(states).toHaveLength(2);
  });

  test("the test message names no session and no task: its shape is its own", () => {
    // Exactly what the route of the console builds, and nothing more: a payload of the test kind
    // carries the type, the title, the state and the moment, never a session or a task.
    const payload: PushTestPayload = {
      type: "test",
      title: "ThinnyTT",
      state: "completed",
      at: "2026-01-01T00:00:00.000Z",
    };
    expect(Object.keys(payload).sort()).toEqual(["at", "state", "title", "type"]);
    // It is a part of the whole the wire may carry, beside the events the daemon raises itself.
    const wire: PushEventPayload = payload;
    expect(wire.type).toBe("test");
  });
});
