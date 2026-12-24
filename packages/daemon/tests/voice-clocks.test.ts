import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VoiceClockRecorder } from "../src/voice-clocks";

describe("VoiceClockRecorder", () => {
  let tmpDir = "";

  afterEach(() => {
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = "";
    }
  });

  const linesOf = (requestId: string): Array<Record<string, unknown>> => {
    const raw = readFileSync(join(tmpDir, `voice-${requestId}.jsonl`), "utf8");
    return raw
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  };

  test("open writes the first line of the request", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const recorder = new VoiceClockRecorder({ dir: tmpDir, now: () => 1000 });
    recorder.open("r1", { startedAt: 1000, startedBy: "hotkey_tap", stt: "local" });
    expect(linesOf("r1")).toEqual([
      { t: "start", requestId: "r1", at: 1000, startedBy: "hotkey_tap", stt: "local" },
    ]);
  });

  test("stamp appends a clock line", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const recorder = new VoiceClockRecorder({ dir: tmpDir, now: () => 1000 });
    recorder.open("r1", { startedAt: 1000 });
    recorder.stamp("r1", "feedback", 1900);
    expect(linesOf("r1")[1]).toEqual({ t: "clock", requestId: "r1", clock: "feedback", at: 1900 });
  });

  test("end writes a summary whose clocks count from the end of speech", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const recorder = new VoiceClockRecorder({ dir: tmpDir, now: () => 1000 });
    recorder.open("r1", { startedAt: 1000, startedBy: "hotkey_tap", stt: "local" });
    recorder.stamp("r1", "feedback", 1900);
    recorder.end("r1", {
      speechEndedAt: 1800,
      committedAt: 1500,
      kind: "shortcut",
      shortcutKind: "scroll_down",
      orderChars: 8,
      model: null,
      ok: true,
    });
    const summary = linesOf("r1").at(-1) as Record<string, unknown>;
    expect(summary).toEqual({
      t: "summary",
      requestId: "r1",
      startedAt: 1000,
      startedBy: "hotkey_tap",
      stt: "local",
      kind: "shortcut",
      shortcutKind: "scroll_down",
      orderChars: 8,
      model: null,
      ok: true,
      clocks: { endpoint: -300, feedback: 100 },
    });
  });

  test("without the end of speech the summary carries no clocks", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const recorder = new VoiceClockRecorder({ dir: tmpDir, now: () => 1000 });
    recorder.open("r1", { startedAt: 1000 });
    recorder.stamp("r1", "action", 1200);
    recorder.end("r1", { kind: "turn", orderChars: 12, model: null, ok: true });
    const summary = linesOf("r1").at(-1) as Record<string, unknown>;
    expect(summary.clocks).toEqual({});
    // The clock line is still in the file: only the summary holds no relative time.
    expect(linesOf("r1").some((line) => line.t === "clock")).toBe(true);
  });

  test("latency groups the requests, counts the ignored ones and gives percentiles", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const recorder = new VoiceClockRecorder({ dir: tmpDir, now: () => 100_000_000 });
    const startedAt = 100_000_000;
    const build = (
      requestId: string,
      kind: "shortcut" | "turn",
      stamps: Array<[string, number]>,
      end: { speechEndedAt: number; committedAt: number; ignored?: boolean },
    ) => {
      recorder.open(requestId, { startedAt });
      for (const [clock, at] of stamps) recorder.stamp(requestId, clock as never, at);
      recorder.end(requestId, {
        speechEndedAt: end.speechEndedAt,
        committedAt: end.committedAt,
        kind,
        shortcutKind: kind === "shortcut" ? "scroll_down" : undefined,
        orderChars: 8,
        model: kind === "turn" ? "claude" : null,
        ok: true,
        ignored: end.ignored,
      });
    };
    // The action ran before the end of speech: shortcut_live.
    build("live1", "shortcut", [["action", startedAt + 500]], { speechEndedAt: startedAt + 1000, committedAt: startedAt + 1200 });
    // The action ran after: shortcut.
    build("end1", "shortcut", [["action", startedAt + 1150]], { speechEndedAt: startedAt + 1000, committedAt: startedAt + 1200 });
    // Three turns whose answers sit 100, 200 and 300 ms after the end of speech.
    build("turn1", "turn", [["answer", startedAt + 1100]], { speechEndedAt: startedAt + 1000, committedAt: startedAt + 1000 });
    build("turn2", "turn", [["answer", startedAt + 1200]], { speechEndedAt: startedAt + 1000, committedAt: startedAt + 1000 });
    build("turn3", "turn", [["answer", startedAt + 1300]], { speechEndedAt: startedAt + 1000, committedAt: startedAt + 1000 });
    // An order dropped as not for him: counted apart.
    build("gone1", "turn", [], { speechEndedAt: startedAt + 1000, committedAt: startedAt + 1000, ignored: true });

    const report = recorder.latency(7);
    expect(report.groups.map((g) => g.group)).toEqual(["shortcut_live", "shortcut", "turn"]);
    const byGroup = Object.fromEntries(report.groups.map((g) => [g.group, g]));
    expect(byGroup.shortcut_live?.count).toBe(1);
    expect(byGroup.shortcut_live?.clocks.action).toEqual({ p50: -500, p95: -500, n: 1 });
    expect(byGroup.shortcut_live?.clocks.endpoint).toEqual({ p50: 200, p95: 200, n: 1 });
    expect(byGroup.shortcut?.count).toBe(1);
    expect(byGroup.shortcut?.clocks.action).toEqual({ p50: 150, p95: 150, n: 1 });
    expect(byGroup.turn?.count).toBe(3);
    expect(byGroup.turn?.clocks.answer).toEqual({ p50: 200, p95: 300, n: 3 });
    expect(report.ignored).toBe(1);
    expect(report.since).toBe(new Date(startedAt).toISOString());
  });

  test("retention keeps only the newest files", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const recorder = new VoiceClockRecorder({ dir: tmpDir, now: () => 1000, keep: 3, pruneEvery: 1 });
    for (let i = 1; i <= 6; i += 1) {
      recorder.open(`r${i}`, { startedAt: 1000 + i });
    }
    const files = readdirSync(tmpDir).filter((f) => f.startsWith("voice-")).sort();
    expect(files).toEqual(["voice-r4.jsonl", "voice-r5.jsonl", "voice-r6.jsonl"]);
  });

  test("a folder that cannot be created throws nothing and keeps the error", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const blocker = join(tmpDir, "blocker");
    writeFileSync(blocker, "a file, not a folder", "utf8");
    const recorder = new VoiceClockRecorder({ dir: join(blocker, "runs"), now: () => 1000 });
    recorder.open("r1", { startedAt: 1000 });
    recorder.stamp("r1", "action", 1100);
    recorder.end("r1", { kind: "turn", orderChars: 4, model: null, ok: true });
    const report = recorder.latency(7);
    expect(report.groups).toHaveLength(3);
    expect(report.groups.every((g) => g.count === 0)).toBe(true);
    expect(report.since).toBeNull();
    expect(recorder.lastError).not.toBeNull();
  });

  test("a stamp on an unknown request is ignored", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const recorder = new VoiceClockRecorder({ dir: tmpDir, now: () => 1000 });
    recorder.stamp("unknown", "action", 1100);
    expect(existsSync(join(tmpDir, "voice-unknown.jsonl"))).toBe(false);
  });

  test("the file never holds a word of the order", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-clocks-"));
    const recorder = new VoiceClockRecorder({ dir: tmpDir, now: () => 1000 });
    recorder.open("r1", { startedAt: 1000 });
    // The recorder never receives the text: the caller gives the count of characters alone.
    recorder.end("r1", { speechEndedAt: 900, committedAt: 1000, kind: "turn", orderChars: 21, model: null, ok: true });
    const raw = readFileSync(join(tmpDir, "voice-r1.jsonl"), "utf8");
    expect(raw).not.toContain("ouvre safari et cherche");
    expect(raw).not.toContain("safari");
  });
});
