import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ComputerUseStepEvent } from "@thinnytt/shared";
import { api } from "../src/api";
import { LiveLine } from "../src/components/LiveLine";
import { STOPPED_RUN_VISIBLE_MS } from "../src/stoppedRun";

// One mounted instance across updates, on a real DOM, as the console holds the live line:
// the shell mounts it once when the chat view opens, and the steps and the batch arrive later.
// The pattern is the reviewer's experiment (review-ui/expanded-defect.test.ts).

// Bun runs the test files of the folder in one process: the DOM this file installs on the
// globals is saved and given back afterwards, so the files that run after it find the console
// without a window exactly as they expect it.
const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "HTMLIFrameElement", "Element", "Node", "getComputedStyle"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];

afterAll(() => {
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

const win = new Window();
const doc = win.document;
globalAny.window = win;
globalAny.document = doc;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.HTMLIFrameElement = win.HTMLIFrameElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;
globalAny.getComputedStyle = win.getComputedStyle.bind(win);

const NOW = "2026-12-23T10:00:00.000Z";

function step(overrides: Partial<ComputerUseStepEvent>): ComputerUseStepEvent {
  return {
    id: "s1",
    action: "click",
    label: "Clic",
    status: "ok",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const baseProps = {
  active: false,
  lang: "fr" as const,
  sending: false,
  runningSessions: [],
  activeMissions: [],
  computerUseSteps: [] as ComputerUseStepEvent[],
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A timestamp of the clock of the console, `ms` ago: a young step of a batch that runs. */
function ago(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

async function withLive(fn: (root: Root, container: HTMLElement) => Promise<void>): Promise<void> {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);
  try {
    await fn(root, container);
  } finally {
    root.unmount();
    await sleep(20);
  }
}

describe("the steps of an already-mounted live line", () => {
  test("a batch that arrives later opens them", async () => {
    await withLive(async (root, container) => {
      root.render(createElement(LiveLine, { ...baseProps }));
      await sleep(30);
      expect(container.innerHTML.includes("nod-live")).toBe(false);

      root.render(
        createElement(LiveLine, {
          ...baseProps,
          computerUseSteps: [step({ id: "s1", status: "running", batchId: "b1", label: "Descend", updatedAt: ago(1000) })],
        }),
      );
      await sleep(30);
      const html = container.innerHTML;
      expect(html.includes("nod-live")).toBe(true);
      expect(html.includes(">Arrêter</button>")).toBe(true);
      // The steps are open: the batch shows itself without a click.
      expect(html.includes("nod-live-steps")).toBe(true);
    });
  });

  test("a stop that lands later opens them", async () => {
    await withLive(async (root, container) => {
      root.render(createElement(LiveLine, { ...baseProps }));
      await sleep(30);

      const stopped = step({
        id: "s1",
        status: "error",
        batchId: "b1",
        stopped: "owner",
        handover: "pointer",
        error: "Look at the screen again before going on.",
        durationMs: 8,
      });
      root.render(
        createElement(LiveLine, { ...baseProps, computerUseSteps: [stopped], now: Date.parse(NOW) + 1000 }),
      );
      await sleep(30);
      const html = container.innerHTML;
      expect(html.includes("Arrêté : tu as repris la main (pointeur)")).toBe(true);
      expect(html.includes("nod-live-steps")).toBe(true);
    });
  });

  test("a collapse holds while the same batch goes on, and a new stop opens again", async () => {
    await withLive(async (root, container) => {
      const running = [step({ id: "s1", status: "running", batchId: "b1", label: "Descend", updatedAt: ago(1000) })];
      root.render(createElement(LiveLine, { ...baseProps, computerUseSteps: running }));
      await sleep(30);
      expect(container.innerHTML.includes("nod-live-steps")).toBe(true);

      // The owner collapses: the steps close.
      const toggle = container.querySelector(".nod-live-toggle");
      expect(toggle).not.toBeNull();
      (toggle as HTMLElement).click();
      await sleep(30);
      expect(container.innerHTML.includes("nod-live-steps")).toBe(false);

      // The same batch goes on, a second step of it arrives: the collapse holds.
      root.render(
        createElement(LiveLine, {
          ...baseProps,
          computerUseSteps: [
            ...running,
            step({ id: "s2", status: "running", batchId: "b1", label: "Clique", updatedAt: ago(500) }),
          ],
        }),
      );
      await sleep(30);
      expect(container.innerHTML.includes("nod-live-steps")).toBe(false);

      // A stop lands: the steps open again.
      root.render(
        createElement(LiveLine, {
          ...baseProps,
          computerUseSteps: [
            ...running,
            step({
              id: "s3",
              status: "error",
              batchId: "b1",
              stopped: "cancelled",
              durationMs: 8,
              createdAt: NOW,
              updatedAt: NOW,
            }),
          ],
          now: Date.parse(NOW) + 1000,
        }),
      );
      await sleep(30);
      const html = container.innerHTML;
      expect(html.includes("nod-live-steps")).toBe(true);
      expect(html.includes("Arrêté : sur ta demande")).toBe(true);
    });
  });

  test("a second stop inside the window reopens the steps on the line of the new stop", async () => {
    await withLive(async (root, container) => {
      const T = Date.parse(NOW);
      const stopA = step({
        id: "s1",
        status: "error",
        batchId: "b1",
        stopped: "owner",
        handover: "pointer",
        durationMs: 8,
      });
      root.render(createElement(LiveLine, { ...baseProps, computerUseSteps: [stopA], now: T + 1000 }));
      await sleep(30);
      expect(container.innerHTML.includes("Arrêté : tu as repris la main (pointeur)")).toBe(true);
      expect(container.innerHTML.includes("nod-live-steps")).toBe(true);

      // The owner collapses while the window of A still runs.
      (container.querySelector(".nod-live-toggle") as HTMLElement).click();
      await sleep(30);
      expect(container.innerHTML.includes("nod-live-steps")).toBe(false);

      // Stop B lands inside that window: the steps open again, and the headline is the line of B.
      const stopB = step({
        id: "s2",
        status: "error",
        batchId: "b1",
        stopped: "cancelled",
        durationMs: 8,
        updatedAt: new Date(T + 3000).toISOString(),
      });
      root.render(
        createElement(LiveLine, { ...baseProps, computerUseSteps: [stopA, stopB], now: T + 4000 }),
      );
      await sleep(30);
      const html = container.innerHTML;
      expect(html.includes("nod-live-steps")).toBe(true);
      expect(html.includes("Arrêté : sur ta demande")).toBe(true);
      expect(html.indexOf("Arrêté : sur ta demande")).toBeLessThan(
        html.indexOf("Arrêté : tu as repris la main (pointeur)"),
      );
    });
  });
});

describe("the nine seconds on a mounted line", () => {
  const T = Date.parse(NOW);
  const stopped = step({
    id: "s1",
    status: "error",
    batchId: "b1",
    stopped: "cancelled",
    error: "model text",
    durationMs: 8,
  });

  test("the injected clock closes the window: awake just before, asleep just after", async () => {
    await withLive(async (root, container) => {
      root.render(createElement(LiveLine, { ...baseProps, computerUseSteps: [stopped], now: T + 8900 }));
      await sleep(30);
      expect(container.innerHTML.includes("Arrêté : sur ta demande")).toBe(true);

      root.render(createElement(LiveLine, { ...baseProps, computerUseSteps: [stopped], now: T + 9500 }));
      await sleep(30);
      expect(container.innerHTML.includes("nod-live")).toBe(false);
    });
  });

  test("with the clock of the console, the line sleeps once the window is over", async () => {
    // The rotation of the phrases is stubbed: nothing re-renders the line here but the timer
    // of the nine seconds, so the sleep can only come from it.
    const originalSetInterval = win.setInterval;
    win.setInterval = (() => 0 as unknown as number) as typeof window.setInterval;
    try {
      await withLive(async (root, container) => {
        // A stop from six seconds ago: fresh now, its window ends in about 3.25 s. Wide
        // margins, so a slow runner does not fail it; without the timer, nothing would
        // re-render the line and it would still be awake past the sleep. Whichever render
        // closes it, the test pins that the line is asleep once the window is over.
        root.render(
          createElement(LiveLine, {
            ...baseProps,
            computerUseSteps: [
              step({ id: "sA", status: "error", batchId: "b1", stopped: "cancelled", durationMs: 8, updatedAt: ago(6000) }),
            ],
          }),
        );
        await sleep(60);
        expect(container.innerHTML.includes("Arrêté : sur ta demande")).toBe(true);

        // No props change: only the timer re-renders the line here.
        await sleep(3600);
        expect(container.innerHTML.includes("nod-live")).toBe(false);
      });
    } finally {
      win.setInterval = originalSetInterval;
    }
  });

  test("the timer schedules again while the stop is still fresh on a clock that does not advance", async () => {
    // The timers of the line are driven by hand: the component asks, the test fires.
    const originalSetTimeout = win.setTimeout;
    const scheduled: Array<number> = [];
    let fire: () => void = () => undefined;
    win.setTimeout = ((fn: () => void, delay?: number) => {
      scheduled.push(delay ?? 0);
      fire = fn;
      return 0 as unknown as number;
    }) as typeof window.setTimeout;
    try {
      const T = Date.parse(NOW);
      await withLive(async (root, container) => {
        const stopped = step({
          id: "s1",
          status: "error",
          batchId: "b1",
          stopped: "cancelled",
          durationMs: 8,
          updatedAt: NOW,
        });
        // The injected clock never moves: the stop is 0 ms old, forever fresh on this clock.
        root.render(createElement(LiveLine, { ...baseProps, computerUseSteps: [stopped], now: T }));
        await sleep(30);
        expect(container.innerHTML.includes("Arrêté : sur ta demande")).toBe(true);
        // One timer pending, its wait read from the injected clock.
        expect(scheduled.length).toBe(1);
        expect(scheduled[0]).toBeGreaterThan(STOPPED_RUN_VISIBLE_MS);

        // The test fires the timer by hand: the stop is still fresh on this clock, so the
        // component schedules again.
        fire();
        await sleep(30);
        expect(container.innerHTML.includes("Arrêté : sur ta demande")).toBe(true);
        expect(scheduled.length).toBe(2);
      });
    } finally {
      win.setTimeout = originalSetTimeout;
    }
  });

  test("the wait of the timer reads the injected clock, not the wall clock", async () => {
    const originalSetTimeout = win.setTimeout;
    const scheduled: Array<number> = [];
    win.setTimeout = ((fn: () => void, delay?: number) => {
      scheduled.push(delay ?? 0);
      return 0 as unknown as number;
    }) as typeof window.setTimeout;
    try {
      // The stop is stamped on the wall clock; the injected clock of the console is sixty
      // seconds behind it. The wait must carry those sixty seconds of future.
      const stamp = new Date().toISOString();
      const stopped = step({
        id: "s1",
        status: "error",
        batchId: "b1",
        stopped: "cancelled",
        durationMs: 8,
        updatedAt: stamp,
      });
      await withLive(async (root, container) => {
        root.render(
          createElement(LiveLine, { ...baseProps, computerUseSteps: [stopped], now: Date.parse(stamp) - 60000 }),
        );
        await sleep(30);
        expect(container.innerHTML.includes("Arrêté : sur ta demande")).toBe(true);
        expect(scheduled.length).toBe(1);
        expect(scheduled[0]).toBeGreaterThan(60000);
      });
    } finally {
      win.setTimeout = originalSetTimeout;
    }
  });
});

describe("the mode and the judgment on a mounted live line", () => {
  test("a step in dry run or in guide says its mode, a step in live says nothing", async () => {
    await withLive(async (root, container) => {
      root.render(
        createElement(LiveLine, {
          ...baseProps,
          computerUseSteps: [
            step({ id: "s1", status: "running", batchId: "b1", mode: "dry_run", label: "Descend", updatedAt: ago(1000) }),
            step({ id: "s2", status: "ok", batchId: "b1", mode: "guide", label: "Montre", updatedAt: ago(900) }),
          ],
        }),
      );
      await sleep(30);
      const html = container.innerHTML;
      expect(html.includes("Essai")).toBe(true);
      expect(html.includes("Guide")).toBe(true);

      root.render(
        createElement(LiveLine, {
          ...baseProps,
          computerUseSteps: [
            step({ id: "s1", status: "running", batchId: "b1", mode: "live", label: "Descend", updatedAt: ago(1000) }),
          ],
        }),
      );
      await sleep(30);
      const live = container.innerHTML;
      expect(live.includes("Essai")).toBe(false);
      expect(live.includes("Guide")).toBe(false);
    });
  });

  test("a step judged risky wears the pill beside its label", async () => {
    await withLive(async (root, container) => {
      root.render(
        createElement(LiveLine, {
          ...baseProps,
          computerUseSteps: [
            step({
              id: "s1",
              status: "running",
              batchId: "b1",
              label: "Envoie",
              risk: { kind: "risky", answer: true, confidence: 0.9, reason: "sends an email", backend: "local", ms: 3 },
              updatedAt: ago(1000),
            }),
          ],
        }),
      );
      await sleep(30);
      const html = container.innerHTML;
      expect(html.includes('class="risk-pill"')).toBe(true);
      expect(html.includes(">risqué</span>")).toBe(true);
      expect(html.indexOf("Envoie")).toBeLessThan(html.indexOf(">risqué</span>"));
    });
  });

  test("a batch stopped by a plan that no longer matches says so", async () => {
    await withLive(async (root, container) => {
      const stale = step({
        id: "s1",
        status: "error",
        batchId: "b1",
        stopped: "stale",
        durationMs: 8,
      });
      root.render(createElement(LiveLine, { ...baseProps, computerUseSteps: [stale], now: Date.parse(NOW) + 1000 }));
      await sleep(30);
      const html = container.innerHTML;
      expect(html.includes("Le plan ne correspond plus à l'écran : j'ai arrêté.")).toBe(true);
    });
  });
});

describe("the stop button of a mounted line", () => {
  test("a refused answer draws a short line with role status", async () => {
    const original = api.cancelComputerUse;
    api.cancelComputerUse = async () => ({ cancelled: false });
    try {
      await withLive(async (root, container) => {
        root.render(
          createElement(LiveLine, {
            ...baseProps,
            computerUseSteps: [step({ id: "s1", status: "running", batchId: "b1", label: "Descend", updatedAt: ago(1000) })],
          }),
        );
        await sleep(30);
        const button = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Arrêter");
        expect(button).not.toBeUndefined();
        (button as HTMLElement).click();
        await sleep(30);
        const note = container.querySelector('[role="status"].nod-live-step-detail');
        expect(note).not.toBeNull();
        expect(note?.textContent).toBe("Le démon n'avait plus rien à arrêter.");
        // The button is back: the answer arrived.
        expect(container.innerHTML.includes("disabled")).toBe(false);
      });
    } finally {
      api.cancelComputerUse = original;
    }
  });

  test("an answer that settles after the batch ended draws nothing", async () => {
    const original = api.cancelComputerUse;
    let answer!: (res: { cancelled: boolean }) => void;
    const gate = new Promise<{ cancelled: boolean }>((resolve) => {
      answer = resolve;
    });
    api.cancelComputerUse = () => gate;
    try {
      await withLive(async (root, container) => {
        // Something else keeps the line awake, so the note would be visible if it drew.
        root.render(
          createElement(LiveLine, {
            ...baseProps,
            active: true,
            computerUseSteps: [step({ id: "s1", status: "running", batchId: "b1", label: "Descend", updatedAt: ago(1000) })],
          }),
        );
        await sleep(30);
        const button = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Arrêter");
        (button as HTMLElement).click();
        await sleep(10);

        // The batch ends before the daemon answers.
        root.render(createElement(LiveLine, { ...baseProps, active: true, computerUseSteps: [] }));
        await sleep(30);
        answer({ cancelled: false });
        await sleep(30);
        expect(container.querySelector('[role="status"].nod-live-step-detail')).toBeNull();
      });
    } finally {
      api.cancelComputerUse = original;
    }
  });

  test("an answer that arrives before the step event keeps the frame clean, then the stop shows", async () => {
    const original = api.cancelComputerUse;
    let answer!: (res: { cancelled: boolean }) => void;
    const gate = new Promise<{ cancelled: boolean }>((resolve) => {
      answer = resolve;
    });
    api.cancelComputerUse = () => gate;
    try {
      await withLive(async (root, container) => {
        root.render(
          createElement(LiveLine, {
            ...baseProps,
            computerUseSteps: [step({ id: "s1", status: "running", batchId: "b1", label: "Descend", updatedAt: ago(1000) })],
          }),
        );
        await sleep(30);
        const button = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Arrêter");
        (button as HTMLElement).click();
        await sleep(10);

        // The daemon answers before the step event lands: for that frame the batch still
        // shows, no note draws, and the button is back without being hidden.
        answer({ cancelled: true });
        await sleep(30);
        const between = container.innerHTML;
        expect(between.includes('[role="status"].nod-live-step-detail')).toBe(false);
        expect(between.includes(">Arrêter</button>")).toBe(true);
        expect(between.includes("disabled")).toBe(false);
        expect(between.includes("Arrêté")).toBe(false);

        // The step event lands: the stopped line draws, and the button goes.
        root.render(
          createElement(LiveLine, {
            ...baseProps,
            computerUseSteps: [
              step({ id: "s1", status: "error", batchId: "b1", stopped: "cancelled", durationMs: 8, updatedAt: ago(1000) }),
            ],
            now: Date.now(),
          }),
        );
        await sleep(30);
        const after = container.innerHTML;
        expect(after.includes("Arrêté : sur ta demande")).toBe(true);
        expect(after.includes(">Arrêter</button>")).toBe(false);
      });
    } finally {
      api.cancelComputerUse = original;
    }
  });
});
