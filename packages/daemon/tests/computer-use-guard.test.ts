import { describe, expect, test } from "bun:test";
import type { ComputerUseActionName, ComputerUseActionRequest } from "@thinnytt/shared";
import {
  changedCells,
  decodeScreenSignature,
  inputKindOf,
  parseActivity,
  POINTER_TOLERANCE,
  SCREEN_CELL_DELTA,
  SCREEN_COLUMNS,
  SCREEN_ROWS,
  shouldLookAtScreen,
  stopsWhenNothingChanged,
  stoppedSubtitle,
  TakeoverWatch,
  type ActivityProbe,
} from "../src/computer-use-guard";

describe("parseActivity", () => {
  test("accepts a well formed answer of the helper", () => {
    const probe = parseActivity({
      ok: true,
      pointer: { x: 120.5, y: 300 },
      sinceKeyDown: 12.5,
      sinceLeftMouseDown: 38000,
      sinceRightMouseDown: null,
      sinceScrollWheel: 3,
    });
    expect(probe).not.toBeNull();
    expect(probe!.pointer).toEqual({ x: 120.5, y: 300 });
    expect(probe!.sinceKeyDown).toBe(12.5);
    expect(probe!.sinceLeftMouseDown).toBe(38000);
    expect(probe!.sinceRightMouseDown).toBeNull();
    expect(probe!.sinceScrollWheel).toBe(3);
  });

  test("refuses a missing or non finite pointer", () => {
    expect(parseActivity({ ok: true })).toBeNull();
    expect(parseActivity({})).toBeNull();
    expect(parseActivity({ pointer: null })).toBeNull();
    expect(parseActivity({ pointer: { x: 1 } })).toBeNull();
    expect(parseActivity({ pointer: { x: "a", y: 2 } })).toBeNull();
    expect(parseActivity({ pointer: { x: Number.NaN, y: 2 } })).toBeNull();
    expect(parseActivity({ pointer: { x: Number.POSITIVE_INFINITY, y: 2 } })).toBeNull();
    expect(parseActivity({ pointer: { x: 1, y: 2, z: 3 } })).not.toBeNull();
  });

  test("a time the system does not give becomes null, and the pointer alone decides the probe", () => {
    const probe = parseActivity({
      pointer: { x: 0, y: 0 },
      sinceKeyDown: "x",
      sinceScrollWheel: Number.NaN,
    });
    expect(probe).not.toBeNull();
    expect(probe!.sinceKeyDown).toBeNull();
    expect(probe!.sinceScrollWheel).toBeNull();
    expect(probe!.sinceLeftMouseDown).toBeNull();
    expect(probe!.sinceRightMouseDown).toBeNull();
  });
});

describe("decodeScreenSignature", () => {
  test("accepts the base64 of columns times rows bytes", () => {
    expect(SCREEN_COLUMNS).toBe(64);
    expect(SCREEN_ROWS).toBe(36);
    const cells = new Uint8Array(SCREEN_COLUMNS * SCREEN_ROWS).fill(7);
    const decoded = decodeScreenSignature({
      ok: true,
      columns: SCREEN_COLUMNS,
      rows: SCREEN_ROWS,
      cells: Buffer.from(cells).toString("base64"),
    });
    expect(decoded).not.toBeNull();
    expect(decoded!.length).toBe(2304);
    expect(decoded![0]).toBe(7);
    expect(decoded![2303]).toBe(7);
  });

  test("refuses a missing or wrongly sized answer", () => {
    expect(decodeScreenSignature({ ok: true })).toBeNull();
    expect(decodeScreenSignature({})).toBeNull();
    expect(decodeScreenSignature({ cells: 12 })).toBeNull();
    expect(decodeScreenSignature({ cells: Buffer.alloc(2303).toString("base64") })).toBeNull();
    expect(decodeScreenSignature({ cells: Buffer.alloc(2305).toString("base64") })).toBeNull();
    expect(decodeScreenSignature({ cells: "not a signature" })).toBeNull();
    expect(decodeScreenSignature({ cells: "" })).toBeNull();
  });
});

describe("changedCells", () => {
  test("counts a cell moved by more than the delta, not one moved by the delta", () => {
    expect(SCREEN_CELL_DELTA).toBe(8);
    const before = new Uint8Array(SCREEN_COLUMNS * SCREEN_ROWS);
    const after = new Uint8Array(before.length);
    after[0] = SCREEN_CELL_DELTA + 1;
    after[1] = SCREEN_CELL_DELTA;
    before[2] = 200;
    after[2] = 200 - SCREEN_CELL_DELTA - 1;
    before[3] = 200;
    after[3] = 200 - SCREEN_CELL_DELTA;
    expect(changedCells(before, after)).toBe(2);
  });

  test("two identical miniatures changed nothing", () => {
    const cells = new Uint8Array(SCREEN_COLUMNS * SCREEN_ROWS).fill(42);
    expect(changedCells(cells, cells)).toBe(0);
  });
});

describe("TakeoverWatch", () => {
  function makeProbe(
    times: Partial<Record<"sinceKeyDown" | "sinceLeftMouseDown" | "sinceRightMouseDown" | "sinceScrollWheel", number | null>>,
    pointer: { x: number; y: number } = { x: 100, y: 200 },
  ): ActivityProbe {
    return {
      pointer,
      sinceKeyDown: null,
      sinceLeftMouseDown: null,
      sinceRightMouseDown: null,
      sinceScrollWheel: null,
      ...times,
    };
  }

  function startedWatch() {
    let t = 1000;
    const watch = new TakeoverWatch({ now: () => t });
    watch.start(makeProbe({}, { x: 100, y: 200 }));
    return {
      watch,
      advance(ms: number) {
        t += ms;
      },
    };
  }

  test("a key pressed 500 ms after the start gives keyboard", () => {
    expect(POINTER_TOLERANCE).toBe(10);
    const w = startedWatch();
    w.advance(500);
    expect(w.watch.check(makeProbe({ sinceKeyDown: 0.5 }))).toBe("keyboard");
  });

  test("the agent typing at t then a probe at t + 300 gives null", () => {
    const w = startedWatch();
    w.advance(500);
    w.watch.agentInput("key", 1500);
    w.advance(300);
    expect(w.watch.check(makeProbe({ sinceKeyDown: 0.3 }))).toBeNull();
  });

  test("a key of the owner 400 ms after a key of the agent gives keyboard", () => {
    const w = startedWatch();
    w.advance(500);
    w.watch.agentInput("key", 1500);
    w.advance(400);
    expect(w.watch.check(makeProbe({ sinceKeyDown: 0 }))).toBe("keyboard");
  });

  test("the pointer 9 points away gives null, 11 points gives pointer", () => {
    const w = startedWatch();
    w.advance(1000);
    expect(w.watch.check(makeProbe({}, { x: 109, y: 200 }))).toBeNull();
    expect(w.watch.check(makeProbe({}, { x: 111, y: 200 }))).toBe("pointer");
    expect(w.watch.check(makeProbe({}, { x: 100, y: 211 }))).toBe("pointer");
  });

  test("after agentPointer(500, 300) the pointer at (505, 302) gives null", () => {
    const w = startedWatch();
    w.watch.agentPointer(500, 300);
    w.advance(200);
    expect(w.watch.check(makeProbe({}, { x: 505, y: 302 }))).toBeNull();
    expect(w.watch.check(makeProbe({}, { x: 520, y: 302 }))).toBe("pointer");
  });

  test("a left click of the owner between two keys of the agent gives mouse: one reference by kind", () => {
    const w = startedWatch();
    w.advance(500);
    w.watch.agentInput("key", 1500);
    w.advance(300);
    w.advance(100);
    w.watch.agentInput("key", 1900);
    w.advance(50);
    // The last key of the agent is the agent's own; the click of the owner has its own reference.
    expect(w.watch.check(makeProbe({ sinceKeyDown: 0.05, sinceLeftMouseDown: 0.15 }))).toBe("mouse");
  });

  test("a probe with null times is ignored for that kind", () => {
    const w = startedWatch();
    w.advance(2000);
    expect(w.watch.check(makeProbe({}))).toBeNull();
    // The pointer is still watched while the times are missing.
    expect(w.watch.check(makeProbe({}, { x: 400, y: 400 }))).toBe("pointer");
  });
});

describe("the tables of the actions", () => {
  function req(action: ComputerUseActionName, extra: Partial<ComputerUseActionRequest> = {}): ComputerUseActionRequest {
    return { action, ...extra };
  }

  test("click and click_element are looked at and stop on nothing changed", () => {
    for (const action of ["click", "click_element"] as const) {
      expect(shouldLookAtScreen(req(action, { x: 1, y: 2 }))).toBe(true);
      expect(stopsWhenNothingChanged(req(action, { x: 1, y: 2 }))).toBe(true);
    }
  });

  test("a key without a modifier but shift is looked at and stops; with cmd, ctrl or alt neither", () => {
    for (const combo of ["return", "shift+return", "shift+a", "a", "f5"]) {
      expect(shouldLookAtScreen(req("key", { combo }))).toBe(true);
      expect(stopsWhenNothingChanged(req("key", { combo }))).toBe(true);
    }
    for (const combo of ["cmd+c", "command+w", "ctrl+shift+z", "control+a", "alt+f4", "option+left", "meta+v", "super+v", "opt+left"]) {
      expect(shouldLookAtScreen(req("key", { combo }))).toBe(false);
      expect(stopsWhenNothingChanged(req("key", { combo }))).toBe(false);
    }
  });

  test("a text of three characters or more is looked at and stops; shorter neither", () => {
    for (const text of ["abc", "hello world", "abc"]) {
      expect(shouldLookAtScreen(req("type", { text }))).toBe(true);
      expect(stopsWhenNothingChanged(req("type", { text }))).toBe(true);
    }
    for (const text of ["", "a", "ab"]) {
      expect(shouldLookAtScreen(req("type", { text }))).toBe(false);
      expect(stopsWhenNothingChanged(req("type", { text }))).toBe(false);
    }
    expect(shouldLookAtScreen(req("type"))).toBe(false);
    expect(stopsWhenNothingChanged(req("type"))).toBe(false);
  });

  test("scroll, open_app and open_url are looked at but go on when nothing changed", () => {
    expect(shouldLookAtScreen(req("scroll", { dy: -3 }))).toBe(true);
    expect(stopsWhenNothingChanged(req("scroll", { dy: -3 }))).toBe(false);
    expect(shouldLookAtScreen(req("open_app", { app: "Notes" }))).toBe(true);
    expect(stopsWhenNothingChanged(req("open_app", { app: "Notes" }))).toBe(false);
    expect(shouldLookAtScreen(req("open_url", { url: "https://example.test" }))).toBe(true);
    expect(stopsWhenNothingChanged(req("open_url", { url: "https://example.test" }))).toBe(false);
  });

  test("the other actions are neither looked at nor stopping", () => {
    const others: ComputerUseActionName[] = [
      "status",
      "request_permissions",
      "list_apps",
      "list_windows",
      "ax_tree",
      "find_elements",
      "screenshot",
      "move",
      "wait",
    ];
    for (const action of others) {
      expect(shouldLookAtScreen(req(action))).toBe(false);
      expect(stopsWhenNothingChanged(req(action))).toBe(false);
    }
  });

  test("inputKindOf names the input an action makes", () => {
    expect(inputKindOf(req("click", { x: 1, y: 2 }))).toBe("leftClick");
    expect(inputKindOf(req("click", { x: 1, y: 2, button: "right" }))).toBe("rightClick");
    expect(inputKindOf(req("click_element", { query: "Envoyer" }))).toBe("leftClick");
    expect(inputKindOf(req("scroll", { dy: -3 }))).toBe("scroll");
    expect(inputKindOf(req("key", { combo: "return" }))).toBe("key");
    expect(inputKindOf(req("type", { text: "abc" }))).toBe("key");
    expect(inputKindOf(req("move", { x: 1, y: 2 }))).toBeNull();
    expect(inputKindOf(req("wait", { delayMs: 10 }))).toBeNull();
    expect(inputKindOf(req("status"))).toBeNull();
    expect(inputKindOf(req("open_app", { app: "Notes" }))).toBeNull();
  });
});

describe("stoppedSubtitle", () => {
  test("says in unaccented French what stopped the run, from the handover field", () => {
    expect(stoppedSubtitle("owner", "keyboard")).toBe("Arrete : tu as repris la main (clavier)");
    expect(stoppedSubtitle("owner", "mouse")).toBe("Arrete : tu as repris la main (souris)");
    expect(stoppedSubtitle("owner", "pointer")).toBe("Arrete : tu as repris la main (pointeur)");
    expect(stoppedSubtitle("owner", null)).toBe("Arrete : tu as repris la main (pointeur)");
    expect(stoppedSubtitle("no_change", null)).toBe("Arrete : rien n a change a l ecran");
    expect(stoppedSubtitle("cancelled", null)).toBe("Arrete : sur ta demande");
    expect(stoppedSubtitle(null, null)).toBeNull();
    expect(stoppedSubtitle(undefined, "keyboard")).toBeNull();
  });
});
