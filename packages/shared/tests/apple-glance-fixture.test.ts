import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildGlance,
  type ScheduleRecord,
  type SessionRecord,
} from "../src/index";

/**
 * The glance fixture the Swift core of the pocket decodes lives beside its Swift
 * sources (`apple/ThinnyPocketCore`), and nothing else ties it to `GlancePayload`.
 * This test reads the same file from the repository and compares its keys,
 * recursively, with the keys of a glance built by `buildGlance`, so a key the type
 * gains or drops fails here until the fixture moves too. The type of every leaf is
 * compared as well, so a count that became a word or a moment that became a number
 * fails here too.
 */

const FIXTURE_PATH = join(import.meta.dir, "..", "..", "..", "apple", "ThinnyPocketCore", "Tests", "Fixtures", "glance.json");

const BASE = "2026-12-25T10:30:00.000Z";

/** A session with only what the glance reads, and plain defaults for the rest. */
function session(overrides: Partial<SessionRecord> & Pick<SessionRecord, "id" | "status">): SessionRecord {
  return {
    projectId: null,
    projectName: "ThinnyTT",
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp/thing",
    worktreePath: null,
    title: `Session ${overrides.id}`,
    titleSource: "daemon",
    origin: "managed",
    lastSummary: "",
    missionId: null,
    closedAt: null,
    archivedAt: null,
    createdAt: BASE,
    updatedAt: BASE,
    parentNativeId: null,
    ...overrides,
  };
}

/** A scheduled task with plain defaults and only what the glance reads changed. */
function schedule(overrides: Partial<ScheduleRecord> & Pick<ScheduleRecord, "id">): ScheduleRecord {
  return {
    title: `Task ${overrides.id}`,
    prompt: "Say hello",
    agentType: "claude",
    projectId: null,
    cwd: null,
    timing: { kind: "once", at: "2099-01-01T08:00:00.000Z" },
    target: "new",
    enabled: true,
    sessionId: null,
    lastRunAt: null,
    nextRunAt: "2099-01-01T08:00:00.000Z",
    runCount: 0,
    createdAt: BASE,
    updatedAt: BASE,
    ...overrides,
  };
}

/**
 * A glance with no null in it: two sessions at work (so `running` is filled and
 * each `since` carries a moment), one finished session (so `last` exists and its
 * `at` carries a moment), one planned task (so `nextRun` exists). Every list has
 * at least one element and every optional field of the type holds a value, so the
 * comparison below sees the full shape of `GlancePayload`.
 */
function fullGlance(): ReturnType<typeof buildGlance> {
  return buildGlance(
    {
      openSessions: [
        session({ id: "r1", status: "running", statusSince: "2026-12-25T10:20:00.000Z" }),
        session({ id: "r2", status: "running", statusSince: "2026-12-25T10:10:00.000Z" }),
      ],
      pendingApprovalCount: 1,
      finished: [session({ id: "f1", status: "completed", statusSince: "2026-12-25T09:58:00.000Z" })],
      nextSchedule: schedule({ id: "s1" }),
    },
    new Date(BASE),
  );
}

/**
 * The rule of the comparison. Keys are compared object by object and list item by
 * list item: a key the type holds must be present in the fixture, a key the fixture
 * holds must be present in the type. Null follows the same key. A spot where the
 * built glance holds a value must be filled in the fixture, so the Swift tests
 * decode the whole shape from real data and never from a fallback of the lenient
 * reader. A spot where the built glance holds null is free: the fixture may hold
 * nothing, null, or a value, since the Swift reader answers the same fallback for
 * all three. List items of the fixture past the end of the built list keep the
 * shape of the first built item, since one list holds one shape.
 */
function compareKeys(expected: unknown, actual: unknown, path: string, problems: string[]): void {
  if (expected === null || expected === undefined) {
    return;
  }
  if (actual === null || actual === undefined) {
    problems.push(`${path || "the glance"}: the type holds a value, the fixture holds ${actual === null ? "null" : "nothing"}`);
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      problems.push(`${path || "the glance"}: the type holds a list, the fixture holds ${typeof actual}`);
      return;
    }
    const shared = Math.min(expected.length, actual.length);
    for (let index = 0; index < shared; index += 1) {
      compareKeys(expected[index], actual[index], `${path}[${index}]`, problems);
    }
    for (let index = shared; index < actual.length; index += 1) {
      compareKeys(expected[0], actual[index], `${path}[${index}]`, problems);
    }
    return;
  }
  if (typeof expected === "object") {
    if (typeof actual !== "object" || Array.isArray(actual)) {
      problems.push(`${path || "the glance"}: the type holds an object, the fixture holds ${Array.isArray(actual) ? "a list" : typeof actual}`);
      return;
    }
    const expectedRecord = expected as Record<string, unknown>;
    const actualRecord = actual as Record<string, unknown>;
    const expectedKeys = Object.keys(expectedRecord);
    const actualKeys = Object.keys(actualRecord);
    for (const key of expectedKeys) {
      compareKeys(expectedRecord[key], actualRecord[key], path ? `${path}.${key}` : key, problems);
    }
    for (const key of actualKeys) {
      if (!expectedKeys.includes(key)) {
        problems.push(`${path ? `${path}.${key}` : key}: the fixture holds it, the type does not`);
      }
    }
    return;
  }
  // A leaf: the type of the value is compared too, so a count that became a word, or a
  // moment that became a number, fails here instead of passing and letting the lenient
  // reader of Swift answer its fallback on the real answer.
  if (typeof expected !== typeof actual) {
    problems.push(`${path || "the glance"}: the type holds a ${typeof expected}, the fixture holds a ${typeof actual}`);
  }
}

describe("the glance fixture the apple core reads", () => {
  test("holds the same keys, recursively, as the glance GlancePayload builds", () => {
    const fixture: unknown = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
    const built = fullGlance();
    // The glance the comparison walks must be full first: a spot the builder leaves
    // empty (a null `last`, an empty `running`) is a spot the comparison would skip,
    // and a drift there would pass both this test and the tests of Swift.
    expect(built.generatedAt).toBeString();
    expect(built.running.length).toBeGreaterThan(0);
    for (const item of built.running) {
      expect(item.since).toBeString();
    }
    expect(built.waiting).toBeGreaterThan(0);
    expect(built.last).not.toBeNull();
    if (built.last) {
      expect(built.last.at).toBeString();
    }
    expect(built.nextRun).not.toBeNull();
    const problems: string[] = [];
    compareKeys(built, fixture, "", problems);
    expect(problems).toEqual([]);
  });
});
