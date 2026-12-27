// @daemon-test loopback
import { describe, expect, test } from "bun:test";
import { isRemotePathAllowed } from "../src/remote-access";
import {
  FIXTURE_FILES,
  TOLD_EVENTS,
  endSnapshot,
  fixtureExists,
  normalized,
  pocketScenario,
  readFixture,
  uncovered,
  writeFixture,
} from "./support/pocketContract";

/** `write` rewrites the specimens after a change of the contract, read and accepted; anything else compares. */
const MODE = process.env.THINNY_POCKET_FIXTURES ?? "compare";

const SNAPSHOT_KEYS = ["sessions", "approvals", "assistantMessages", "projects", "schedules"];

function keepKeys(value: unknown, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!value || typeof value !== "object") return out;
  const source = value as Record<string, unknown>;
  for (const key of keys) out[key] = source[key] ?? null;
  return out;
}

describe("the contract between the daemon and the Kotlin core", () => {
  test("every answer of the routes the phone uses is written once and never drifts", async () => {
    const rig = await pocketScenario();
    try {
      // The snapshot of the end: the first socket saw an empty world, its snapshot having come
      // on open, so a second one reads the state as the scenario left it. The frames of the
      // first stay what they are.
      const snapshot = await endSnapshot(rig);
      const captured: Record<string, unknown> = {
        "glance.json": await rig.answer("GET", "/api/glance"),
        "sessions.json": await rig.answer("GET", "/api/sessions"),
        "session-detail.json": await rig.answer("GET", `/api/sessions/${rig.sessionId}`),
        "schedules.json": await rig.answer("GET", "/api/schedules"),
        "schedule-runs.json": await rig.answer("GET", `/api/schedules/${rig.scheduleId}/runs`),
        "projects.json": await rig.answer("GET", "/api/projects"),
        "snapshot.json": keepKeys(snapshot?.payload, SNAPSHOT_KEYS),
        "ws-events.json": [...rig.frames.filter((frame) => frame.type !== "snapshot"), ...TOLD_EVENTS],
        "assistant-reply.json": rig.assistantReply,
        "assistant-message.json": rig.assistantReply.message,
      };
      for (const file of FIXTURE_FILES) {
        if (MODE === "write" || !fixtureExists(file)) {
          writeFixture(file, captured[file]);
          continue;
        }
        // A capture that is missing is a fault of the scenario: it says so, instead of comparing
        // nothing. The shape alone binds: a key of the specimen must exist in the answer with the
        // same JSON type; a key the daemon adds and a value that changes are free.
        const answer = captured[file];
        if (answer === undefined) throw new Error(`the scenario captured nothing for ${file}`);
        const gap = uncovered(readFixture(file), normalized(answer));
        expect(gap, gap ? `${file}: ${gap}` : undefined).toBeNull();
      }
      expect(FIXTURE_FILES.every((file) => fixtureExists(file))).toBe(true);
    } finally {
      await rig.close();
    }
    // Above the sum of the waits the scenario can meet, even in a process that carries the
    // whole suite: each phase has 20 s, and the scenario holds a dozen of them.
  }, 90_000);

  test("the routes of the phone stay allowed by the second ear", () => {
    const routes = [
      ["GET", "/api/glance"],
      ["GET", "/api/sessions"],
      ["POST", "/api/sessions"],
      ["GET", "/api/sessions/s-1"],
      ["POST", "/api/sessions/s-1/messages"],
      ["POST", "/api/sessions/s-1/retry"],
      ["POST", "/api/sessions/s-1/cancel"],
      ["POST", "/api/sessions/s-1/reopen"],
      ["POST", "/api/sessions/s-1/archive"],
      ["DELETE", "/api/sessions/s-1"],
      ["POST", "/api/approvals/a-1/resolve"],
      ["GET", "/api/schedules"],
      ["PATCH", "/api/schedules/t-1"],
      ["POST", "/api/schedules/t-1/enabled"],
      ["POST", "/api/schedules/t-1/run"],
      ["GET", "/api/schedules/t-1/runs"],
      ["GET", "/api/projects"],
      ["POST", "/api/assistant/message"],
    ] as const;
    for (const [method, path] of routes) {
      expect(isRemotePathAllowed(method, path)).toBe(true);
    }
  });
});

describe("the comparison of shapes", () => {
  test("a key the answer adds is free", () => {
    expect(uncovered({ a: 1 }, { a: 1, b: "added" })).toBeNull();
  });

  test("a dropped key fails with its path", () => {
    expect(uncovered({ a: { b: 1 } }, { a: {} })).toBe("$.a.b is missing");
  });

  test("a retyped key fails with its path", () => {
    expect(uncovered({ a: 1 }, { a: "1" })).toBe("$.a is a string, the specimen holds a number");
  });

  test("a longer and a shorter array pass, an empty one where the specimen holds elements fails", () => {
    expect(uncovered([1, 2], [1, 2, 3])).toBeNull();
    expect(uncovered([1, 2, 3], [1])).toBeNull();
    expect(uncovered([1], [])).toBe("$ has no element");
  });

  test("a number that changes value passes, null against a string fails", () => {
    expect(uncovered({ count: 1 }, { count: 7 })).toBeNull();
    expect(uncovered({ count: 1.5 }, { count: 2 })).toBeNull();
    expect(uncovered({ count: null }, { count: "none" })).toBe("$.count is a string, the specimen holds null");
  });

  test("the frames of the link compare without their order", () => {
    const specimen = [
      { type: "session.updated", payload: { status: "idle" } },
      { type: "slime.state", payload: { mood: "idle" } },
    ];
    const answer = [
      { type: "slime.state", payload: { mood: "awake" } },
      { type: "session.updated", payload: { status: "running" } },
      { type: "notify", payload: { title: "a type the specimen does not know" } },
    ];
    expect(uncovered(specimen, answer)).toBeNull();
  });

  test("a frame of a type the specimen holds but the answer lacks fails", () => {
    const specimen = [
      { type: "session.updated", payload: { status: "idle" } },
      { type: "notify", payload: { title: "ThinnyTT" } },
    ];
    expect(uncovered(specimen, [{ type: "session.updated", payload: { status: "idle" } }])).toBe(
      "$[1] has no frame of the type notify in the answer",
    );
  });
});
