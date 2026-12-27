// @daemon-test loopback
import { describe, expect, test } from "bun:test";
import { isRemotePathAllowed } from "../src/remote-access";
import {
  FIXTURE_FILES,
  TOLD_EVENTS,
  fixtureExists,
  normalized,
  pocketScenario,
  readFixture,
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
      const snapshot = rig.frames.find((frame) => frame.type === "snapshot");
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
        expect(readFixture(file)).toEqual(captured[file] === undefined ? undefined : normalized(captured[file]));
      }
      expect(FIXTURE_FILES.every((file) => fixtureExists(file))).toBe(true);
    } finally {
      await rig.close();
    }
  }, 30_000);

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
