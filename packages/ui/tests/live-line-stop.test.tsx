import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComputerUseStepEvent } from "@thinnytt/shared";
import { ComputerUseStopButton } from "../src/components/ComputerUseFeed";
import { LiveLine, liveStepDetail } from "../src/components/LiveLine";
import type { UiLang } from "../src/i18n";
import { ntr, type NodKey } from "../src/nodStrings";
import { BATCH_RUNNING_MAX_AGE_MS, STOPPED_RUN_VISIBLE_MS, type StoppedRunKey } from "../src/stoppedRun";
import { str } from "../src/settingsStrings";

// The live line of the Simple shell, where the steps of Computer Use really arrive: the line
// wakes while a batch runs, says why a run stopped for nine seconds, and offers the stop.
// Rendered once, without a browser, as the tests of the feed are; the clock is injected.

const NOW = "2026-12-23T10:00:00.000Z";
const MODEL_TEXT = "Look at the screen again before going on.";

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

/** A timestamp of the clock of the console, one second ago: a young step of a batch that runs. */
function young(): string {
  return new Date(Date.now() - 1000).toISOString();
}

function renderLive(
  props: Partial<Parameters<typeof LiveLine>[0]> & { lang?: UiLang } = {},
): string {
  return renderToStaticMarkup(
    createElement(LiveLine, {
      active: false,
      lang: props.lang ?? "fr",
      sending: false,
      runningSessions: [],
      activeMissions: [],
      computerUseSteps: [],
      ...props,
    }),
  ).replaceAll("&#x27;", "'");
}

const lineIn = (lang: UiLang) => (key: NodKey, vars?: Record<string, string | number>) =>
  ntr(lang, key, vars);

describe("the live line while a batch of Computer Use runs", () => {
  test("wakes for a batch alone, with a usable stop button", () => {
    const html = renderLive({
      computerUseSteps: [step({ id: "s1", status: "running", batchId: "b1", label: "Descend", updatedAt: young() })],
    });
    expect(html).toContain("nod-live");
    expect(html).toContain(">Arrêter</button>");
    expect(html).not.toContain("disabled");
  });

  test("says Stop when the console is in English", () => {
    const html = renderLive({
      lang: "en",
      computerUseSteps: [step({ id: "s1", status: "running", batchId: "b1", label: "Scroll down", updatedAt: young() })],
    });
    expect(html).toContain(">Stop</button>");
    expect(html).not.toContain(">Arrêter</button>");
  });

  test("stays dark without a batch, and for a single action running alone", () => {
    const done = renderLive({ computerUseSteps: [step({ id: "s1", status: "ok", durationMs: 12 })] });
    expect(done).not.toContain("nod-live");
    expect(done).not.toContain(">Arrêter</button>");
    const single = renderLive({
      computerUseSteps: [step({ id: "s1", status: "running", batchId: null })],
    });
    expect(single).not.toContain("nod-live");
    expect(single).not.toContain(">Arrêter</button>");
  });

  test("no longer counts a running step whose answer is three minutes old, and still counts a young one", () => {
    const T = Date.parse(NOW);
    const stale = renderLive({
      computerUseSteps: [
        step({
          id: "s1",
          status: "running",
          batchId: "b1",
          label: "Descend",
          // Stamped from the constant itself: a change of the constant is followed, a change
          // under the young step is caught.
          updatedAt: new Date(T - (BATCH_RUNNING_MAX_AGE_MS + 1000)).toISOString(),
        }),
      ],
      now: T,
    });
    // A daemon gone, or a helper call that hangs: the line sleeps instead of offering a stop
    // that can only fail.
    expect(stale).not.toContain("nod-live");
    const young = renderLive({
      computerUseSteps: [
        step({
          id: "s1",
          status: "running",
          batchId: "b1",
          label: "Descend",
          updatedAt: new Date(T - 30000).toISOString(),
        }),
      ],
      now: T,
    });
    expect(young).toContain("nod-live");
    expect(young).toContain(">Arrêter</button>");
  });

  test("draws the button disabled while its stop is in flight, never hidden", () => {
    const flight = renderToStaticMarkup(
      createElement(ComputerUseStopButton, {
        batchRunning: true,
        stopping: true,
        onStop: () => undefined,
        label: ntr("fr", "liveStop"),
      }),
    );
    expect(flight).toContain("disabled");
    expect(flight).toContain(">Arrêter</button>");
  });
});

describe("the nine seconds of a stop on the live line", () => {
  const STOP_AT = Date.parse(NOW);
  const stopped = step({
    id: "s1",
    status: "error",
    batchId: "b1",
    stopped: "owner",
    handover: "pointer",
    error: MODEL_TEXT,
    durationMs: 8,
  });

  test("the headline is the stopped line while the stop is fresh", () => {
    const fresh = renderLive({ computerUseSteps: [stopped], now: STOP_AT + 8000 });
    expect(fresh).toContain("Arrêté : tu as repris la main (pointeur)");
    // The stopped line takes the place of the rotating phrase.
    expect(fresh).not.toContain("Je rassemble les fils");
    // Nothing runs any more: no stop button.
    expect(fresh).not.toContain(">Arrêter</button>");
  });

  test("the line goes back to sleep once the nine seconds are over", () => {
    const over = renderLive({ computerUseSteps: [stopped], now: STOP_AT + STOPPED_RUN_VISIBLE_MS + 1000 });
    expect(over).not.toContain("nod-live");
    expect(over).not.toContain("Arrêté");
  });

  test("says the same in English", () => {
    const fresh = renderLive({ lang: "en", computerUseSteps: [stopped], now: STOP_AT + 8000 });
    expect(fresh).toContain("Stopped: you took over (pointer)");
    expect(fresh).not.toContain("Arrêté");
  });
});

describe("the details of the steps of the live line", () => {
  test("a stopped step shows its line, a failure its error, an ordinary step what it showed", () => {
    expect(liveStepDetail(step({ status: "error", stopped: "no_change", error: MODEL_TEXT }), lineIn("fr")))
      .toBe("Arrêté : rien n'a changé à l'écran");
    expect(liveStepDetail(step({ status: "error", stopped: "cancelled", error: MODEL_TEXT }), lineIn("en")))
      .toBe("Stopped: at your request");
    expect(liveStepDetail(step({ status: "error", error: "The click did not land" }), lineIn("fr")))
      .toBe("The click did not land");
    expect(liveStepDetail(step({ status: "ok", action: "wait", label: "Pause", detail: "1500 ms" }), lineIn("fr")))
      .toBe("1500 ms");
    expect(liveStepDetail(step({ status: "ok", action: "wait", label: "Pause" }), lineIn("fr")))
      .toBe("wait");
  });

  test("the steps draw expanded while a batch runs or a stop is fresh", () => {
    const running = renderLive({
      computerUseSteps: [step({ id: "s1", status: "running", batchId: "b1", label: "Descend", updatedAt: young() })],
    });
    expect(running).toContain("nod-live-steps");
    const stopped = step({ id: "s1", status: "error", batchId: "b1", stopped: "owner", handover: "pointer", durationMs: 8 });
    const fresh = renderLive({ computerUseSteps: [stopped], now: Date.parse(NOW) + 1000 });
    expect(fresh).toContain("nod-live-steps");
    expect(fresh).toContain("Arrêté : tu as repris la main (pointeur)");
  });
});

describe("the wires of the stop on the live line", () => {
  test("the button asks the daemon, its answer becomes the line under the row", () => {
    const uiRoot = new URL("..", import.meta.url).pathname;
    const source = readFileSync(join(uiRoot, "src/components/LiveLine.tsx"), "utf8");
    expect(source).toContain("requestStopBatch(() => api.cancelComputerUse()");
    // What the daemon answers becomes the notes of the line, unless the batch ended while the
    // answer travelled: a note under a run that is over says nothing.
    expect(source).toContain('if (runningIdAtClick.current === runningIdNow.current) setStopNote(ntr(lang, "liveStopRefused"))');
    expect(source).toContain('if (runningIdAtClick.current === runningIdNow.current) setStopNote(ntr(lang, "liveStopFailed", { detail }))');
    expect(source).toContain("kept: () => undefined");
    // The note of a stop does not outlive its batch, as in the feed.
    expect(source).toContain("const runningId = computerUseSteps.find((step) => step.status === \"running\")?.id ?? null;");
    expect(source).toMatch(/useEffect\(\(\) => \{\s*setStopNote\(null\);\s*\}, \[runningId\]\)/);
    // The line stays for the nine seconds of a stop, and wakes for a batch whose steps are young.
    expect(source).toContain("STOPPED_RUN_VISIBLE_MS");
    expect(source).toMatch(/const visible = active \|\| batchRunning \|\| stopFresh;/);
    expect(source).toMatch(/computerUseSteps\.some\(\(step\) => batchStillRunning\(step, now\)\)/);
  });

  test("the Simple shell wakes the live line for a batch of Computer Use", () => {
    const uiRoot = new URL("..", import.meta.url).pathname;
    const source = readFileSync(join(uiRoot, "src/components/SimpleWorkspace.tsx"), "utf8");
    expect(source).toMatch(
      /const liveActive = sendingAssistant \|\| runningSessions\.length > 0 \|\| activeMissions\.length > 0 \|\| batchRunning;/,
    );
    expect(source).toMatch(/computerUseSteps\.some\(\(step\) => batchStillRunning\(step, Date\.now\(\)\)\)/);
  });
});

describe("the stopped keys of the two dictionaries", () => {
  test("say the same in the settings dictionary and in the nod dictionary, in fr and in en", () => {
    const keys: StoppedRunKey[] = [
      "computerUseStoppedOwner",
      "computerUseStoppedNoChange",
      "computerUseStoppedCancelled",
      "computerUseHandoverKeyboard",
      "computerUseHandoverMouse",
      "computerUseHandoverPointer",
    ];
    for (const key of keys) {
      expect(ntr("fr", key)).toBe(str("fr", key));
      expect(ntr("en", key)).toBe(str("en", key));
    }
  });
});
