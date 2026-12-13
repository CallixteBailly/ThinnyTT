import { describe, expect, test } from "bun:test";
import type { SessionMessage } from "@thinnytt/shared";
import { segmentToneClass, turnDurationLegend, turnDurationSegments } from "../src/components/chat/turnDurations";

function call(id: string, durationMs: number | null, toolName = "Bash", input = '{"command":"ls -la"}'): SessionMessage {
  return {
    id,
    sessionId: "s1",
    role: "assistant",
    kind: "tool_call",
    content: "",
    toolName,
    toolInput: input,
    durationMs,
    createdAt: "2026-12-05T09:27:00.000Z",
  };
}

describe("The segments of the duration band", () => {
  test("one segment per known call, tones cycling, closing on the leftover time", () => {
    const calls = [call("a", 40000), call("b", 110000), call("c", 53000)];
    const segments = turnDurationSegments(calls, 240000, "fr");
    expect(segments).toHaveLength(4);
    expect(segments[0]?.tone).toBe(0);
    expect(segments[0]?.durationMs).toBe(40000);
    expect(segments[0]?.grow).toBe(40000);
    expect(segments[1]?.tone).toBe(1);
    expect(segments[1]?.durationMs).toBe(110000);
    expect(segments[2]?.tone).toBe(2);
    expect(segments[3]?.tone).toBe(-1);
    expect(segments[3]?.durationMs).toBe(37000);
    expect(segments[3]?.label).toBe("Hors appels d'outils");
  });

  test("no closing segment when the calls fill the turn, or when the turn is unmeasured", () => {
    const calls = [call("a", 40000), call("b", 110000)];
    expect(turnDurationSegments(calls, 150000, "fr")).toHaveLength(2);
    expect(turnDurationSegments(calls, null, "fr")).toHaveLength(2);
    expect(turnDurationSegments(calls, undefined, "fr")).toHaveLength(2);
  });

  test("a call under a second stays off the band", () => {
    const segments = turnDurationSegments([call("a", 500), call("b", 2000), call("c", 999)], null, "fr");
    expect(segments).toHaveLength(1);
    expect(segments[0]?.durationMs).toBe(2000);
  });

  test("an unknown duration on every call hides the band entirely", () => {
    expect(turnDurationSegments([call("a", null), call("b", null)], 5000, "fr")).toEqual([]);
    expect(turnDurationSegments([], 5000, "fr")).toEqual([]);
  });

  test("the band is empty without calls even when the turn lasted", () => {
    expect(turnDurationSegments([], 120000, "en")).toEqual([]);
  });
});

describe("The legend under the band", () => {
  test("names the four longest calls in the order of the band, then the closing segment", () => {
    const calls = [
      call("a", 10000),
      call("b", 90000),
      call("c", 30000),
      call("d", 70000),
      call("e", 50000),
    ];
    const segments = turnDurationSegments(calls, 260000, "fr");
    const legend = turnDurationLegend(segments, "fr");
    expect(legend).toHaveLength(5);
    // The four longest calls (b, c, d, e), in the order of the band, so each entry maps to its
    // segment; the shortest call (a) is left out; the closing segment comes last.
    expect(legend.map((entry) => entry.duration)).toEqual(["1 min 30", "30 s", "1 min 10", "50 s", "10 s"]);
    expect(legend.map((entry) => entry.tone)).toEqual([1, 2, 0, 1, -1]);
    expect(legend[0]?.label).toBe("Terminal · ls -la");
    expect(legend[4]?.closing).toBe(true);
    expect(legend.slice(0, 4).every((entry) => !entry.closing)).toBe(true);
  });

  test("the tones of the band read the same on a segment and on its swatch", () => {
    expect([0, 1, 2, -1].map(segmentToneClass)).toEqual(["is-tone-0", "is-tone-1", "is-tone-2", "is-rest"]);
  });

  test("durations read in the language of the interface", () => {
    const segments = turnDurationSegments([call("a", 90000)], 120000, "en");
    const legend = turnDurationLegend(segments, "en");
    expect(legend[0]?.duration).toBe("1m 30s");
    expect(legend[1]?.label).toBe("Outside tool calls");
    expect(legend[1]?.duration).toBe("30s");
  });
});
