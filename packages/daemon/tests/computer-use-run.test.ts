import { describe, expect, test } from "bun:test";
import type { ComputerUseStepEvent } from "@thinnytt/shared";
import { ComputerUseService } from "../src/computer-use";

const POINTER = { x: 100, y: 200 };
const EMPTY_CELLS = Buffer.alloc(64 * 36).toString("base64");
/** A miniature that differs from the empty one: an action that changed the screen. */
const CHANGED_CELLS = (() => {
  const bytes = Buffer.alloc(64 * 36);
  bytes[0] = 200;
  bytes[700] = 200;
  return bytes.toString("base64");
})();
/** Cost of one helper process in the fake clock. */
const TICK_MS = 300;

interface FakeState {
  pointer: { x: number; y: number };
  sinceKeyDown: number | null;
  /** Whether the command `activity` answers at all (a probe of the helper can fail). */
  activityOk: boolean;
  signatureOk: boolean;
  /** When set, the captures after this count answer `ok: false`. */
  signatureFailAfter?: number;
  sinceLeftMouseDown: number | null;
  cells: string;
}

interface FakeOptions {
  /** Runs when an action subcommand is about to run, before its answer is built. */
  onAction?: (
    subcommand: string,
    index: number,
    state: FakeState,
    self: { cancel(): boolean; isRunning(): boolean },
  ) => void;
  /** The JSON an action subcommand answers, instead of `{ ok: true }`. */
  actionAnswer?: (subcommand: string, index: number) => Record<string, unknown> | undefined;
  /**
   * When set, the first sliced sleep of the service hangs on a gate only the test can open: a
   * batch sits inside its wait while the test does what it wants around it.
   */
  holdFirstSleep?: boolean;
}

function makeService(options: FakeOptions = {}) {
  let t = 1_000_000;
  const state: FakeState = {
    pointer: { ...POINTER },
    sinceKeyDown: 38000,
    activityOk: true,
    signatureOk: true,
    sinceLeftMouseDown: 38000,
    cells: EMPTY_CELLS,
  };
  const calls: string[][] = [];
  const sleeps: number[] = [];
  const actionCounts = new Map<string, number>();
  let signatureCalls = 0;
  // The gate of `holdFirstSleep`: the test is told when the first sliced sleep began, and opens
  // the gate to let the batch go on.
  let releaseHeldSleep: (() => void) | null = null;
  const heldSleepGate = options.holdFirstSleep
    ? new Promise<void>((resolveGate) => {
        releaseHeldSleep = resolveGate;
      })
    : null;
  let resolveFirstSleepEntered: (() => void) | null = null;
  const firstSleepEntered = new Promise<void>((resolve) => {
    resolveFirstSleepEntered = resolve;
  });
  let firstHeldSleepSeen = false;
  const service = new ComputerUseService({
    getConfig: () => ({ enabled: true, requireApproval: false }),
    runner: async (args) => {
      t += TICK_MS;
      calls.push(args);
      const sub = args[0] ?? "";
      if (sub === "activity") {
        if (!state.activityOk) {
          return { exitCode: 1, stdout: JSON.stringify({ ok: false, error: "Helper is busy" }), stderr: "" };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            pointer: state.pointer,
            sinceKeyDown: state.sinceKeyDown,
            sinceLeftMouseDown: state.sinceLeftMouseDown,
            sinceRightMouseDown: 38000,
            sinceScrollWheel: 38000,
          }),
          stderr: "",
        };
      }
      if (sub === "screen-signature") {
        signatureCalls++;
        const fails =
          !state.signatureOk ||
          (state.signatureFailAfter !== undefined && signatureCalls > state.signatureFailAfter);
        if (fails) {
          return {
            exitCode: 1,
            stdout: JSON.stringify({ ok: false, error: "Screen Recording permission required" }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, columns: 64, rows: 36, cells: state.cells }),
          stderr: "",
        };
      }
      const index = (actionCounts.get(sub) ?? 0) + 1;
      actionCounts.set(sub, index);
      options.onAction?.(sub, index, state, {
        cancel: () => service.cancelRun(),
        isRunning: () => service.isRunning(),
      });
      const answer = options.actionAnswer?.(sub, index) ?? { ok: true };
      return { exitCode: 0, stdout: JSON.stringify(answer), stderr: "" };
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      if (heldSleepGate && !firstHeldSleepSeen) {
        firstHeldSleepSeen = true;
        resolveFirstSleepEntered!();
        await heldSleepGate;
      }
    },
    now: () => t,
  });
  return {
    service,
    calls,
    sleeps,
    state,
    firstSleepEntered,
    releaseHeldSleep: () => releaseHeldSleep?.(),
  };
}

describe("a run of several steps", () => {
  test("stops before step 2 when the owner pressed a key, with the text of the keyboard", async () => {
    const { service, calls, state } = makeService({
      onAction: (_sub, index, st) => {
        if (index === 1) {
          st.cells = CHANGED_CELLS;
          st.sinceKeyDown = 0.05;
        }
      },
    });
    const events: ComputerUseStepEvent[] = [];
    service.onStep((e) => events.push(e));
    const res = await service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "key", combo: "a" },
        { action: "key", combo: "b" },
        { action: "key", combo: "c" },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.stopped).toBe("owner");
    expect(res.completed).toBe(1);
    expect(res.results).toHaveLength(2);
    expect(res.results[0]!.ok).toBe(true);
    expect(res.results[1]!.ok).toBe(false);
    expect(res.results[1]!.action).toBe("key");
    expect(res.results[1]!.stopped).toBe("owner");
    expect(res.results[1]!.handover).toBe("keyboard");
    expect(res.results[1]!.durationMs).toBe(0);
    expect(res.results[1]!.error).toBe(
      "Stopped before step 2/3 (Touche b): the owner typed on the keyboard. Look at the screen again before going on.",
    );
    // Only the first key reached macOS.
    expect(calls.filter((c) => c[0] === "key")).toHaveLength(1);
    const stoppedEvents = events.filter((e) => e.stopped);
    expect(stoppedEvents).toHaveLength(1);
    expect(stoppedEvents[0]!.status).toBe("error");
    expect(stoppedEvents[0]!.stepIndex).toBe(2);
    expect(stoppedEvents[0]!.handover).toBe("keyboard");
    expect(stoppedEvents[0]!.error).toBe(res.results[1]!.error);
  });

  test("stops on no_change after a click, while a scroll only carries the flag", async () => {
    const click = makeService();
    const clickRes = await click.service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "click", x: 100, y: 200 }, { action: "key", combo: "return" }],
    });
    expect(clickRes.ok).toBe(false);
    expect(clickRes.stopped).toBe("no_change");
    expect(clickRes.completed).toBe(1);
    expect(clickRes.results[0]!.ok).toBe(true);
    expect(clickRes.results[0]!.visibleChange).toBe(false);
    expect(clickRes.results[1]!.ok).toBe(false);
    expect(clickRes.results[1]!.stopped).toBe("no_change");
    expect(clickRes.results[1]!.durationMs).toBe(0);
    // The text names the step that changed nothing, and stays attached to the step that did not run.
    expect(clickRes.results[1]!.error).toBe(
      'Stopped at step 1/2 (Clic (100, 200)): nothing changed on screen. The next step did not run. Look at the screen again (computer_screenshot or computer_read_ui) before going on.',
    );
    // The look of the click: one signature before, one 250 ms after, one 450 ms later.
    expect(click.sleeps).toEqual([250, 450]);
    expect(click.calls.filter((c) => c[0] === "screen-signature")).toHaveLength(3);

    const scroll = makeService({
      onAction: (sub, _index, st) => {
        // The key that follows changes the screen, so the run goes on past it.
        if (sub === "key") st.cells = CHANGED_CELLS;
      },
    });
    const scrollRes = await scroll.service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "scroll", dy: -3 }, { action: "key", combo: "return" }],
    });
    expect(scrollRes.ok).toBe(true);
    expect(scrollRes.completed).toBe(2);
    expect(scrollRes.stopped).toBeUndefined();
    expect(scrollRes.results[0]!.visibleChange).toBe(false);
    expect(scrollRes.results[1]!.ok).toBe(true);
  });

  test("cancelRun stops a batch in progress, and says false when none runs", async () => {
    let cancelReply = false;
    let runningDuring = false;
    let fake: ReturnType<typeof makeService> | null = null;
    fake = makeService({
      onAction: (_sub, index, _state, self) => {
        if (index === 1) {
          runningDuring = self.isRunning();
          cancelReply = self.cancel();
        }
      },
    });
    const events: ComputerUseStepEvent[] = [];
    fake.service.onStep((e) => events.push(e));
    // Modifier keys: the run is not looked at, so only the cancel decides.
    const res = await fake.service.executeBatch({
      defaultDelayMs: 40,
      steps: [
        { action: "key", combo: "cmd+a" },
        { action: "key", combo: "cmd+b" },
        { action: "key", combo: "cmd+c" },
      ],
    });
    expect(runningDuring).toBe(true);
    expect(cancelReply).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.stopped).toBe("cancelled");
    expect(res.completed).toBe(1);
    expect(res.results[1]!.ok).toBe(false);
    expect(res.results[1]!.stopped).toBe("cancelled");
    expect(res.results[1]!.error).toBe(
      "Stopped before step 2/3 (Touche cmd+b): the owner asked to stop.",
    );
    // The wait between the steps ended at once: not a single slice, and no second key.
    expect(fake.sleeps).toEqual([]);
    expect(fake.calls.filter((c) => c[0] === "key")).toHaveLength(1);
    const stoppedEvents = events.filter((e) => e.stopped);
    expect(stoppedEvents).toHaveLength(1);
    expect(stoppedEvents[0]!.status).toBe("error");
    expect(stoppedEvents[0]!.stepIndex).toBe(2);
    // With no batch in progress, the cancel says so.
    expect(fake.service.isRunning()).toBe(false);
    expect(fake.service.cancelRun()).toBe(false);
  });

  test("the guard starts late when the first reading failed, and catches the next handover", async () => {
    const fake = makeService({
      onAction: (sub, index, st) => {
        if (sub === "key" && index === 1) {
          st.activityOk = true;
        }
        if (sub === "key" && index === 2) {
          // The owner pressed a key while the second command key ran.
          st.sinceKeyDown = 0.05;
        }
      },
    });
    fake.state.activityOk = false;
    const res = await fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "key", combo: "cmd+a" },
        { action: "key", combo: "cmd+b" },
        { action: "key", combo: "cmd+c" },
      ],
    });
    // The first step ran without a guard; the handover of the second gap stopped the third step.
    expect(res.stopped).toBe("owner");
    expect(res.completed).toBe(2);
    expect(res.results[2]!.stopped).toBe("owner");
    expect(res.results[2]!.handover).toBe("keyboard");
    expect(res.results[2]!.error).toContain("the owner typed on the keyboard");
    expect(fake.calls.filter((c) => c[0] === "key")).toHaveLength(2);
  });

  test("a handover by the distance of the pointer stops the batch", async () => {
    const fake = makeService({
      onAction: (_sub, index, st) => {
        if (index === 1) st.pointer = { x: 400, y: 300 };
      },
    });
    const res = await fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "key", combo: "cmd+a" },
        { action: "key", combo: "cmd+b" },
        { action: "key", combo: "cmd+c" },
      ],
    });
    expect(res.stopped).toBe("owner");
    expect(res.completed).toBe(1);
    expect(res.results[1]!.stopped).toBe("owner");
    expect(res.results[1]!.handover).toBe("pointer");
    expect(res.results[1]!.error).toContain("the owner moved the pointer");
    expect(fake.calls.filter((c) => c[0] === "key")).toHaveLength(1);
  });

  test("a handover by the mouse says so, with its kind on the result and the event", async () => {
    const fake = makeService({
      onAction: (_sub, index, st) => {
        if (index === 1) st.sinceLeftMouseDown = 0.05;
      },
    });
    const events: ComputerUseStepEvent[] = [];
    fake.service.onStep((e) => events.push(e));
    const res = await fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "key", combo: "cmd+a" },
        { action: "key", combo: "cmd+b" },
        { action: "key", combo: "cmd+c" },
      ],
    });
    expect(res.stopped).toBe("owner");
    expect(res.results[1]!.stopped).toBe("owner");
    expect(res.results[1]!.handover).toBe("mouse");
    expect(res.results[1]!.error).toContain("the owner used the mouse or the trackpad");
    const stoppedEvents = events.filter((e) => e.stopped);
    expect(stoppedEvents[0]!.handover).toBe("mouse");
  });

  test("a type interrupted inside a batch stops it with no extra result", async () => {
    const fake = makeService({
      actionAnswer: (sub) =>
        sub === "type"
          ? { ok: false, error: "Typing stopped: the pointer moved", interrupted: true, typed: 3, length: 11 }
          : undefined,
    });
    const events: ComputerUseStepEvent[] = [];
    fake.service.onStep((e) => events.push(e));
    const res = await fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "type", text: "hello world" }, { action: "key", combo: "cmd+c" }],
    });
    expect(res.ok).toBe(false);
    expect(res.stopped).toBe("owner");
    expect(res.completed).toBe(0);
    // The interrupted step ran and failed: it is the last result, no step follows it.
    expect(res.results).toHaveLength(1);
    expect(res.results[0]!.ok).toBe(false);
    expect(res.results[0]!.stopped).toBe("owner");
    expect(res.results[0]!.handover).toBe("pointer");
    expect(res.results[0]!.error).toBe(
      "Typing stopped after 3 characters: the owner moved the pointer. Look at the screen again before going on.",
    );
    expect(fake.calls.filter((c) => c[0] === "key")).toHaveLength(0);
    const stoppedEvents = events.filter((e) => e.stopped);
    expect(stoppedEvents).toHaveLength(1);
    expect(stoppedEvents[0]!.handover).toBe("pointer");
    expect(stoppedEvents[0]!.error).toBe(res.results[0]!.error);
  });

  test("a cancel during a step wait ends the wait at once", async () => {
    const fake = makeService();
    const events: ComputerUseStepEvent[] = [];
    fake.service.onStep((e) => {
      events.push(e);
      if (e.action === "wait" && e.status === "running") fake.service.cancelRun();
    });
    const startedAt = Date.now();
    const res = await fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "wait", delayMs: 2000 }, { action: "key", combo: "cmd+c" }],
    });
    const elapsed = Date.now() - startedAt;
    // The whole 2 s of the wait did not elapse: the cancel cut it inside the batch.
    expect(elapsed).toBeLessThan(1000);
    expect(res.stopped).toBe("cancelled");
    expect(res.completed).toBe(1);
    expect(res.results[1]!.stopped).toBe("cancelled");
    // The wait did not go through the sliced sleep either: the flag was set before it began.
    expect(fake.sleeps).toEqual([]);
    // The key after the wait never reached macOS.
    expect(fake.calls.filter((c) => c[0] === "key")).toHaveLength(0);
    const stoppedEvents = events.filter((e) => e.stopped);
    expect(stoppedEvents).toHaveLength(1);
    expect(stoppedEvents[0]!.stepIndex).toBe(2);
  });

  test("a wait cut by a stop reports the time it really waited, a whole wait its full delay", async () => {
    const fake = makeService({ holdFirstSleep: true });
    const runningBatch = fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "wait", delayMs: 2000 }, { action: "key", combo: "cmd+a" }],
    });
    // The batch sits inside the first slice of its wait; the owner asks to stop there.
    await fake.firstSleepEntered;
    const events: ComputerUseStepEvent[] = [];
    fake.service.onStep((e) => events.push(e));
    expect(fake.service.cancelRun()).toBe(true);
    fake.releaseHeldSleep();
    const res = await runningBatch;
    expect(res.results[0]!.ok).toBe(true);
    const waitedMs = (res.results[0]!.data as { waitedMs: number }).waitedMs;
    expect(waitedMs).toBeGreaterThan(0);
    expect(waitedMs).toBeLessThan(2000);
    // The event of the step says the same number as the result.
    const waitOk = events.find((e) => e.action === "wait" && e.status === "ok");
    expect(waitOk!.detail).toBe(`${waitedMs} ms`);
    expect(res.stopped).toBe("cancelled");

    // A wait that ran whole still reports the delay it was given.
    const whole = makeService();
    const wholeEvents: ComputerUseStepEvent[] = [];
    whole.service.onStep((e) => wholeEvents.push(e));
    const wholeRes = await whole.service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "wait", delayMs: 120 }, { action: "key", combo: "cmd+a" }],
    });
    expect((wholeRes.results[0]!.data as { waitedMs: number }).waitedMs).toBe(120);
    const wholeOk = wholeEvents.find((e) => e.action === "wait" && e.status === "ok");
    expect(wholeOk!.detail).toBe("120 ms");
  });

  test("a wait alone keeps its plain sleep, outside a batch", async () => {
    const fake = makeService();
    const res = await fake.service.executeAction({ action: "wait", delayMs: 20 });
    expect(res.ok).toBe(true);
    // The plain timer of a single action does not go through the sliced sleep of the service.
    expect(fake.sleeps).toEqual([]);
  });

  test("no_change on the last step stops the batch with no extra result", async () => {
    const fake = makeService();
    const res = await fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "click", x: 100, y: 200 }],
    });
    expect(res.stopped).toBe("no_change");
    // The step went through; the text omits the sentence about the next step.
    expect(res.results).toHaveLength(1);
    expect(res.results[0]!.ok).toBe(true);
    expect(res.results[0]!.visibleChange).toBe(false);
    expect(res.error).toBe(
      "Stopped at step 1/1 (Clic (100, 200)): nothing changed on screen. Look at the screen again (computer_screenshot or computer_read_ui) before going on.",
    );
  });
});

describe("a single action", () => {
  test("a click with an unchanged miniature carries visibleChange false", async () => {
    const { service, calls, sleeps } = makeService();
    const res = await service.executeAction({ action: "click", x: 100, y: 200 });
    expect(res.ok).toBe(true);
    expect(res.visibleChange).toBe(false);
    expect((res.data as Record<string, unknown>).visibleChange).toBe(false);
    expect((res.data as Record<string, unknown>).note).toBe("The screen did not change after this action.");
    expect(sleeps).toEqual([250, 450]);
    expect(calls.filter((c) => c[0] === "screen-signature")).toHaveLength(3);
  });

  test("a key with modifiers is not looked at", async () => {
    const { service, calls, sleeps } = makeService();
    const res = await service.executeAction({ action: "key", combo: "cmd+c" });
    expect(res.ok).toBe(true);
    expect(res.visibleChange).toBeUndefined();
    expect(calls.some((c) => c[0] === "screen-signature")).toBe(false);
    expect(sleeps).toEqual([]);
  });

  test("a failed capture leaves the flag absent and the batch goes on", async () => {
    const fake = makeService();
    fake.state.signatureOk = false;
    const res = await fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "key", combo: "return" }, { action: "key", combo: "b" }],
    });
    expect(res.ok).toBe(true);
    expect(res.completed).toBe(2);
    expect(res.stopped).toBeUndefined();
    expect(res.results[0]!.ok).toBe(true);
    expect(res.results[0]!.visibleChange).toBeUndefined();
    expect(res.results[1]!.ok).toBe(true);
    expect(fake.sleeps).toEqual([]);
  });

  test("a second capture that fails after a good first leaves the flag absent", async () => {
    const fake = makeService();
    fake.state.signatureFailAfter = 1;
    const res = await fake.service.executeAction({ action: "click", x: 100, y: 200 });
    expect(res.ok).toBe(true);
    expect(res.visibleChange).toBeUndefined();
    // The look gave up at the failed second capture: no third signature, no 450 ms wait.
    expect(fake.sleeps).toEqual([250]);
    expect(fake.calls.filter((c) => c[0] === "screen-signature")).toHaveLength(2);
  });

  test("a type that answers interrupted gives stopped owner with the pointer", async () => {
    const { service, calls, events } = makeInterrupted();
    const res = await service.executeAction({ action: "type", text: "hello world" });
    expect(res.ok).toBe(false);
    expect(res.stopped).toBe("owner");
    expect(res.handover).toBe("pointer");
    expect(res.error).toBe(
      "Typing stopped after 7 characters: the owner moved the pointer. Look at the screen again before going on.",
    );
    // The look stops with the typing: the signature before the action, none after.
    expect(calls.filter((c) => c[0] === "screen-signature")).toHaveLength(1);
    const errors = events.filter((e) => e.status === "error");
    expect(errors[errors.length - 1]!.stopped).toBe("owner");
    expect(errors[errors.length - 1]!.handover).toBe("pointer");
  });

  function makeInterrupted() {
    const events: ComputerUseStepEvent[] = [];
    const calls: string[][] = [];
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async (args) => {
        calls.push(args);
        const sub = args[0] ?? "";
        if (sub === "activity") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ ok: true, pointer: POINTER, sinceKeyDown: 38000, sinceLeftMouseDown: 38000, sinceRightMouseDown: 38000, sinceScrollWheel: 38000 }),
            stderr: "",
          };
        }
        if (sub === "screen-signature") {
          return { exitCode: 0, stdout: JSON.stringify({ ok: true, columns: 64, rows: 36, cells: EMPTY_CELLS }), stderr: "" };
        }
        return {
          exitCode: 1,
          stdout: JSON.stringify({
            ok: false,
            error: "Typing stopped: the pointer moved",
            interrupted: true,
            typed: 7,
            length: 11,
          }),
          stderr: "",
        };
      },
      sleep: async () => {},
    });
    service.onStep((e) => events.push(e));
    return { service, calls, events };
  }

  test("pointerLocation answers the pointer of activity", async () => {
    const fake = makeService();
    fake.state.pointer = { x: 512, y: 384 };
    expect(await fake.service.pointerLocation()).toEqual({ x: 512, y: 384 });
    fake.state.pointer = { x: Number.NaN, y: 12 };
    expect(await fake.service.pointerLocation()).toBeNull();
  });
});

describe("batches that overlap", () => {
  test("one stop asked while two batches run stops both, and neither runs its remaining step", async () => {
    let firstActions = 0;
    let cancelReply = false;
    const fake = makeService({
      onAction: (_sub, _index, _state, self) => {
        firstActions++;
        // The two batches interleave on the same fake helper: when the second one reaches its
        // first action, both are in flight and neither has finished.
        if (firstActions === 2) cancelReply = self.cancel();
      },
    });
    const runningA = fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "key", combo: "cmd+a" },
        { action: "key", combo: "cmd+b" },
      ],
    });
    const runningB = fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "key", combo: "cmd+d" },
        { action: "key", combo: "cmd+e" },
      ],
    });
    const [resA, resB] = await Promise.all([runningA, runningB]);
    expect(cancelReply).toBe(true);
    expect(resA.ok).toBe(false);
    expect(resA.stopped).toBe("cancelled");
    expect(resA.completed).toBe(1);
    expect(resA.results[1]!.stopped).toBe("cancelled");
    expect(resB.ok).toBe(false);
    expect(resB.stopped).toBe("cancelled");
    expect(resB.completed).toBe(1);
    expect(resB.results[1]!.stopped).toBe("cancelled");
    // Only the first key of each batch reached macOS.
    expect(fake.calls.filter((c) => c[0] === "key")).toHaveLength(2);
    expect(fake.service.isRunning()).toBe(false);
  });

  test("a stop asked while A waits is not erased when a second batch starts after it", async () => {
    const fake = makeService({ holdFirstSleep: true });
    const runningA = fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "wait", delayMs: 2000 },
        { action: "key", combo: "cmd+a" },
        { action: "key", combo: "cmd+b" },
      ],
    });
    // A sits inside the first slice of its wait; the owner asks to stop there.
    await fake.firstSleepEntered;
    expect(fake.service.cancelRun()).toBe(true);
    // B starts before A read the stop again: the stop must stay A's, and B is a new run.
    const runningB = fake.service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "key", combo: "cmd+c" },
        { action: "key", combo: "cmd+d" },
      ],
    });
    fake.releaseHeldSleep();
    const [resA, resB] = await Promise.all([runningA, runningB]);
    expect(resA.stopped).toBe("cancelled");
    expect(resA.completed).toBe(1);
    expect(resA.results[1]!.stopped).toBe("cancelled");
    expect(resB.ok).toBe(true);
    expect(resB.completed).toBe(2);
    expect(resB.stopped).toBeUndefined();
    // B's keys reached macOS, the keys of A after its wait did not.
    expect(fake.calls.filter((c) => c[0] === "key").map((c) => c[2])).toEqual(["cmd+c", "cmd+d"]);
  });

  test("cancelRun says false with no batch, and the service is free once every batch ended, a throw included", async () => {
    const { service } = makeService();
    expect(service.cancelRun()).toBe(false);
    expect(service.isRunning()).toBe(false);
    const throwing = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async () => {
        throw new Error("Helper exploded");
      },
      sleep: async () => {},
    });
    await expect(
      throwing.executeBatch({ defaultDelayMs: 0, steps: [{ action: "key", combo: "cmd+a" }] }),
    ).rejects.toThrow("Helper exploded");
    expect(throwing.isRunning()).toBe(false);
    expect(throwing.cancelRun()).toBe(false);
  });
});
