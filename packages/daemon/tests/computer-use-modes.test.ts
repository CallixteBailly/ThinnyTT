import { describe, expect, test } from "bun:test";
import type { ComputerUseInkEvent, ComputerUseMode, ComputerUseStepEvent } from "@thinnytt/shared";
import { ComputerUseService } from "../src/computer-use";
import { computerBatchFromTool, computerUseToolSchemas, isComputerUseTool } from "../src/computer-use-tools";

const EMPTY_CELLS = Buffer.alloc(64 * 36).toString("base64");
const ACTIVITY = {
  ok: true,
  pointer: { x: 100, y: 200 },
  sinceKeyDown: 38000,
  sinceLeftMouseDown: 38000,
  sinceRightMouseDown: 38000,
  sinceScrollWheel: 38000,
};

interface FakeOptions {
  mode?: ComputerUseMode;
  /** The JSON an action subcommand answers, instead of `{ ok: true }`. */
  answer?: (sub: string) => Record<string, unknown> | undefined;
}

/**
 * A service over a recording runner, with the recorders of the ink and of the clocks. Everything
 * the test needs to read lands in one `trace`, in the true order: "ink", "clock:pointer",
 * "call:<subcommand>", "clock:action".
 */
function makeService(options: FakeOptions = {}) {
  const trace: string[] = [];
  const calls: string[][] = [];
  const inks: ComputerUseInkEvent[] = [];
  const clocks: Array<{ clock: string; at: number }> = [];
  const sleeps: number[] = [];
  const service = new ComputerUseService({
    getConfig: () => ({ enabled: true, requireApproval: false, mode: options.mode ?? "live" }),
    runner: async (args) => {
      trace.push(`call:${args[0] ?? ""}`);
      calls.push(args);
      const sub = args[0] ?? "";
      if (sub === "activity") {
        return { exitCode: 0, stdout: JSON.stringify(ACTIVITY), stderr: "" };
      }
      if (sub === "screen-signature") {
        return { exitCode: 0, stdout: JSON.stringify({ ok: true, columns: 64, rows: 36, cells: EMPTY_CELLS }), stderr: "" };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify(options.answer?.(sub) ?? { ok: true }),
        stderr: "",
      };
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    onInk: (event) => {
      trace.push("ink");
      inks.push(event);
    },
    onClock: (clock, at) => {
      trace.push(`clock:${clock}`);
      clocks.push({ clock, at });
    },
  });
  return { service, trace, calls, inks, clocks, sleeps };
}

describe("the three modes of Computer Use", () => {
  test("guide refuses an acting action with no call, and the read-only ones still run", async () => {
    const fake = makeService({ mode: "guide" });
    const res = await fake.service.executeAction({ action: "click", x: 10, y: 20 });
    expect(res.ok).toBe(false);
    expect(res.refused).toBe(true);
    expect(res.reason).toBe("guide_mode");
    expect(fake.calls).toEqual([]);

    const shot = await fake.service.executeAction({ action: "screenshot" });
    expect(shot.ok).toBe(true);
    expect(fake.calls.some((call) => call[0] === "screenshot")).toBe(true);
  });

  test("guide draws a circle with computer_guide, and the helper is not called", async () => {
    const fake = makeService({ mode: "guide" });
    const res = await fake.service.executeAction({
      action: "guide",
      ink: "circle",
      rect: { x: 10, y: 10, width: 100, height: 50 },
    });
    expect(res.ok).toBe(true);
    expect(fake.calls).toEqual([]);
    expect(fake.inks).toHaveLength(1);
    expect(fake.inks[0]).toMatchObject({
      shapes: [{ kind: "circle", rect: { x: 10, y: 10, width: 100, height: 50 } }],
      ttlMs: 8000,
      clearAll: false,
    });
  });

  test("guide with ink clear sends the event that erases every mark", async () => {
    const fake = makeService({ mode: "guide" });
    const res = await fake.service.executeAction({ action: "guide", ink: "clear" });
    expect(res.ok).toBe(true);
    expect(fake.inks[0]).toEqual({ shapes: [], ttlMs: 0, clearAll: true });
  });

  test("a mark entirely outside the displays is refused with the reason said", async () => {
    const fake = makeService({ mode: "guide" });
    const res = await fake.service.executeAction({
      action: "guide",
      ink: "circle",
      rect: { x: -5000, y: 10, width: 100, height: 50 },
    });
    expect(res.ok).toBe(false);
    expect(res.refused).toBe(true);
    expect(String(res.error)).toContain("outside the displays");
    expect(fake.inks).toEqual([]);
  });

  test("an arrow carries its tip and its tail, and a caption of 61 characters is refused", async () => {
    const fake = makeService({ mode: "guide" });
    const arrow = await fake.service.executeAction({
      action: "guide",
      ink: "arrow",
      x: 400,
      y: 300,
      fromX: 100,
      fromY: 500,
    });
    expect(arrow.ok).toBe(true);
    expect(fake.inks[0]!.shapes[0]).toMatchObject({ kind: "arrow", tip: { x: 400, y: 300 }, tail: { x: 100, y: 500 } });

    const tooLong = await fake.service.executeAction({
      action: "guide",
      ink: "label",
      rect: { x: 20, y: 20, width: 200, height: 40 },
      caption: "a".repeat(61),
    });
    expect(tooLong.ok).toBe(false);
    expect(tooLong.refused).toBe(true);
    expect(fake.inks).toHaveLength(1);
  });

  test("dry_run answers a simulated click with its ring of 28, types nothing and still waits", async () => {
    const fake = makeService({ mode: "dry_run" });
    const click = await fake.service.executeAction({ action: "click", x: 10, y: 20 });
    expect(click.ok).toBe(true);
    expect(click.simulated).toBe(true);
    expect(click.target).toEqual({ x: -4, y: 6, width: 28, height: 28 });
    // Nothing acting was posted: no helper call at all for the click.
    expect(fake.calls).toEqual([]);
    expect(fake.inks[0]!.ttlMs).toBe(2500);
    expect(fake.inks[0]!.shapes.some((shape) => shape.kind === "ring" && shape.rect?.width === 28)).toBe(true);
    expect(fake.inks[0]!.shapes.some((shape) => shape.kind === "label" && shape.text === "Essai")).toBe(true);
    expect(fake.clocks.some((entry) => entry.clock === "pointer")).toBe(true);

    const typing = await fake.service.executeAction({ action: "type", text: "bonjour", pressEnter: true });
    expect(typing.ok).toBe(true);
    expect(typing.simulated).toBe(true);
    expect(String(typing.summary)).toContain("7");
    expect(String(typing.summary)).toContain("Return");

    const pause = await fake.service.executeAction({ action: "wait", delayMs: 5 });
    expect(pause.ok).toBe(true);
  });

  test("live sends the target marker and the pointer clock before the click, and stamps action after it", async () => {
    const fake = makeService({ mode: "live" });
    const res = await fake.service.executeAction({ action: "click", x: 300, y: 200 });
    expect(res.ok).toBe(true);
    expect(fake.inks[0]).toMatchObject({ shapes: [{ kind: "target", tip: { x: 300, y: 200 } }], ttlMs: 900 });
    expect(fake.clocks.map((entry) => entry.clock)).toEqual(["pointer", "action"]);
    const atClick = fake.trace.indexOf("call:click");
    expect(fake.trace.indexOf("ink")).toBeLessThan(atClick);
    expect(fake.trace.indexOf("clock:pointer")).toBeLessThan(atClick);
    expect(fake.trace.indexOf("clock:action")).toBeGreaterThan(atClick);
  });

  test("a batch waits 60 ms between the steps by default and its result carries the mode", async () => {
    const fake = makeService({ mode: "live" });
    const res = await fake.service.executeBatch({
      steps: [
        { action: "key", combo: "cmd+a" },
        { action: "key", combo: "cmd+b" },
        { action: "key", combo: "cmd+c" },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("live");
    // Two gaps of 60 ms, sliced by the cancel watch of the service (50 ms at most).
    expect(fake.sleeps).toEqual([50, 10, 50, 10]);
  });

  test("the batch reader keeps a guide step, and the tools offer the guide and the press", () => {
    const batch = computerBatchFromTool({ steps: [{ action: "guide", ink: "point", x: 1, y: 2 }] });
    expect(batch.steps).toHaveLength(1);
    expect(batch.steps[0]).toMatchObject({ action: "guide", ink: "point", x: 1, y: 2 });

    const names = computerUseToolSchemas().map((tool) => tool.name);
    expect(names).toContain("computer_guide");
    expect(isComputerUseTool("computer_guide")).toBe(true);
    const guide = computerUseToolSchemas().find((tool) => tool.name === "computer_guide");
    expect(guide?.input_schema).toMatchObject({ type: "object" });
    const clickElement = computerUseToolSchemas().find((tool) => tool.name === "computer_click_element");
    expect(clickElement?.input_schema).toMatchObject({
      properties: { press: { type: "string", enum: ["auto", "mouse"] } },
    });
  });

  test("the press of a click_element goes to the helper and its truth lands in the result", async () => {
    const fake = makeService({
      answer: (sub) =>
        sub === "click-element"
          ? {
              ok: true,
              app: "Notes",
              x: 120,
              y: 80,
              matched: { title: "Envoyer" },
              totalMatches: 1,
              pressedBy: "accessibility",
              verified: null,
              uncertain: true,
              rect: { x: 100, y: 60, width: 40, height: 20 },
            }
          : undefined,
    });
    const res = await fake.service.executeAction({ action: "click_element", query: "Envoyer", press: "mouse" });
    expect(res.ok).toBe(true);
    const call = fake.calls.find((entry) => entry[0] === "click-element");
    expect(call).toContain("--press");
    expect(call).toContain("mouse");
    expect(res.pressedBy).toBe("accessibility");
    expect(res.verified).toBeNull();
    // The text for the model (the data of the result) says the press may have run.
    const data = res.data as Record<string, unknown>;
    expect(data.uncertain).toBe(true);
    expect(data.rect).toEqual({ x: 100, y: 60, width: 40, height: 20 });
    expect(String(data.note)).toContain("may have run");
  });
});

describe("the modes through a batch", () => {
  test("in guide the acting steps of a batch are refused, one by one with stopOnError off", async () => {
    const fake = makeService({ mode: "guide" });
    const res = await fake.service.executeBatch({
      stopOnError: false,
      steps: [
        { action: "key", combo: "cmd+a" },
        { action: "screenshot" },
        { action: "key", combo: "cmd+b" },
      ],
    });
    expect(res.mode).toBe("guide");
    expect(res.results[0]!.refused).toBe(true);
    expect(res.results[1]!.ok).toBe(true);
    expect(res.results[2]!.refused).toBe(true);
    expect(res.completed).toBe(1);
    expect(fake.calls.every((call) => call[0] === "screenshot" || call[0] === "activity")).toBe(true);
  });

  test("a step event still ends, and a dry_run batch carries its mode", async () => {
    const fake = makeService({ mode: "dry_run" });
    const events: ComputerUseStepEvent[] = [];
    fake.service.onStep((event) => events.push(event));
    const res = await fake.service.executeBatch({
      steps: [{ action: "click", x: 10, y: 20 }, { action: "key", combo: "cmd+c" }],
    });
    expect(res.mode).toBe("dry_run");
    expect(res.ok).toBe(true);
    // Every step reached a terminal event: the Slime is not left on a running step.
    const running = events.filter((event) => event.status === "running");
    const ended = events.filter((event) => event.status !== "running");
    expect(running.length).toBeGreaterThan(0);
    expect(ended.length).toBe(running.length);
  });
});
