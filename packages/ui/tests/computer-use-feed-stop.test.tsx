import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComputerUseStepEvent } from "@thinnytt/shared";
import { BATCH_RUNNING_MAX_AGE_MS } from "../src/stoppedRun";
import {
  ComputerUseFeed,
  ComputerUseStopButton,
  ComputerUseStopNote,
  requestStopBatch,
  stoppedStepLine,
  type StopBatchHooks,
} from "../src/components/ComputerUseFeed";
import { LangProvider, type UiLang } from "../src/i18n";
import { str, type SettingsStringKey } from "../src/settingsStrings";

// The feed of Computer Use while a batch runs: the button that asks the daemon to stop the
// batch, and the line of a run that stopped on purpose (drawn without a prefix of failure).
// Rendered once, without a browser: what shows is what shows first.

const NOW = "2026-12-23T10:00:00.000Z";

function young(): string {
  return new Date(Date.now() - 1000).toISOString();
}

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

function renderFeed(steps: ComputerUseStepEvent[], lang: UiLang = "fr"): string {
  return renderToStaticMarkup(
    createElement(LangProvider, { lang }, createElement(ComputerUseFeed, { steps, onClear: () => undefined })),
  );
}

describe("the stop button of the Computer Use feed", () => {
  test("shows at rest while a step runs inside a batch, before the answer of the daemon", () => {
    const html = renderFeed([
      step({ id: "s1", status: "ok", durationMs: 12 }),
      step({ id: "s2", status: "running", batchId: "b1", stepIndex: 2, stepTotal: 5, label: "Descend", updatedAt: young() }),
    ]);
    expect(html).toContain(">Arrêter</button>");
    // At rest the button is usable: no disabled attribute on it.
    expect(html).not.toMatch(/disabled[^>]*>Arrêter</);
    // The button sits in the head of the feed, before the rows of the steps.
    expect(html.indexOf(">Arrêter</button>")).toBeLessThan(html.indexOf("cua-live-list"));
  });

  test("says Stop when the console is in English", () => {
    const html = renderFeed(
      [step({ id: "s1", status: "running", batchId: "b1", label: "Scroll down", updatedAt: young() })],
      "en",
    );
    expect(html).toContain(">Stop</button>");
    expect(html).not.toContain(">Arrêter</button>");
  });

  test("shows nowhere when nothing runs inside a batch", () => {
    const done = renderFeed([step({ id: "s1", status: "ok", durationMs: 12 })]);
    expect(done).not.toContain(">Arrêter</button>");
    // A single action running alone (no batch) is not stoppable from the feed.
    const single = renderFeed([step({ id: "s1", status: "running", batchId: null })]);
    expect(single).not.toContain(">Arrêter</button>");
  });

  test("no longer offers the stop for a batch whose step is three minutes old, and still for a young one", () => {
    const T = Date.now();
    const stale = renderFeed([
      step({
        id: "s1",
        status: "running",
        batchId: "b1",
        label: "Descend",
        updatedAt: new Date(T - (BATCH_RUNNING_MAX_AGE_MS + 1000)).toISOString(),
      }),
    ]);
    // A daemon gone, or a helper call that hangs: the rows stay, the button goes.
    expect(stale).toContain("Descend");
    expect(stale).not.toContain(">Arrêter</button>");
    const young = renderFeed([
      step({ id: "s1", status: "running", batchId: "b1", label: "Descend", updatedAt: new Date(T - 30000).toISOString() }),
    ]);
    expect(young).toContain(">Arrêter</button>");
  });

  test("keeps the stop while a young batch runs behind a stale running step", () => {
    const T = Date.now();
    const html = renderFeed([
      step({
        id: "s1",
        status: "running",
        batchId: "b1",
        label: "Descend",
        updatedAt: new Date(T - (BATCH_RUNNING_MAX_AGE_MS + 1000)).toISOString(),
      }),
      step({ id: "s2", status: "running", batchId: "b2", label: "Monte", updatedAt: new Date(T - 1000).toISOString() }),
    ]);
    // A hung batch left its stale step in the array, a new batch runs after it: the button of
    // the new batch stays. The stale step may keep the head label alone.
    expect(html).toContain(">Arrêter</button>");
    expect(html).toContain("Descend");
  });
});

describe("a step whose run stopped on purpose", () => {
  test("draws its own text, without the prefix of a failure", () => {
    const html = renderFeed([
      step({ id: "s1", status: "ok", durationMs: 12 }),
      step({
        id: "s2",
        status: "error",
        batchId: "b1",
        stepIndex: 2,
        stepTotal: 5,
        stopped: "owner",
        handover: "keyboard",
        error: "Arrete : tu as repris la main (clavier)",
        durationMs: 8,
      }),
    ]);
    expect(html).toContain("Arrete : tu as repris la main (clavier)");
    expect(html).not.toContain("Erreur");
  });
});

/** A cancel the test answers by hand, so the in-flight moment exists. */
function deferredCancel(): { promise: Promise<{ cancelled: boolean }>; answer: (res: { cancelled: boolean }) => void } {
  let answer!: (res: { cancelled: boolean }) => void;
  const promise = new Promise<{ cancelled: boolean }>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}

/** The recorder of what one click did, in the order it did it. */
function recorder(): { calls: string[]; details: string[]; hooks: StopBatchHooks } {
  const calls: string[] = [];
  const details: string[] = [];
  const hooks: StopBatchHooks = {
    begin: () => calls.push("begin"),
    kept: () => calls.push("kept"),
    refused: () => calls.push("refused"),
    failed: (detail) => {
      details.push(detail);
      calls.push("failed");
    },
    settle: () => calls.push("settle"),
  };
  return { calls, details, hooks };
}

/** Lets the microtasks of one answer run out before the test reads what was recorded. */
async function settled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("the click on the stop button", () => {
  test("is drawn usable at rest, and drawn disabled while its request is in flight", () => {
    const renderStop = (stopping: boolean): string =>
      renderToStaticMarkup(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(ComputerUseStopButton, { batchRunning: true, stopping, onStop: () => undefined }),
        ),
      );
    const rest = renderStop(false);
    expect(rest).toContain(">Arrêter</button>");
    expect(rest).not.toContain("disabled");
    const flight = renderStop(true);
    // The request waits for its answer: the button waits with it, drawn but not usable.
    expect(flight).toContain("disabled");
    expect(flight).toContain(">Arrêter</button>");
  });

  test("with a daemon that refuses, draws the refused line", async () => {
    const { calls, hooks } = recorder();
    const gate = deferredCancel();
    requestStopBatch(() => gate.promise, hooks);
    // In flight: begun, and the button not settled yet.
    expect(calls).toEqual(["begin"]);
    gate.answer({ cancelled: false });
    await settled();
    expect(calls).toEqual(["begin", "refused", "settle"]);
    // The refused line is what the feed draws for that answer.
    const html = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(ComputerUseStopNote, { note: "Le démon n'avait plus rien à arrêter." })),
    ).replaceAll("&#x27;", "'");
    expect(html).toContain("cua-live-err");
    expect(html).toContain("Le démon n'avait plus rien à arrêter.");
  });

  test("with a daemon that keeps the stop, draws no note", async () => {
    const { calls, hooks } = recorder();
    const gate = deferredCancel();
    requestStopBatch(() => gate.promise, hooks);
    gate.answer({ cancelled: true });
    await settled();
    expect(calls).toEqual(["begin", "kept", "settle"]);
    expect(renderToStaticMarkup(createElement(ComputerUseStopNote, { note: null }))).not.toContain("cua-live-row");
  });

  test("with a daemon that does not answer, draws the failed line with the reason", async () => {
    const { calls, details, hooks } = recorder();
    requestStopBatch(
      async () => {
        throw new Error("HTTP 503");
      },
      hooks,
    );
    await settled();
    expect(calls).toEqual(["begin", "failed", "settle"]);
    expect(details).toEqual(["HTTP 503"]);
    const html = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(ComputerUseStopNote, { note: "Le démon n'a pas répondu : HTTP 503" })),
    ).replaceAll("&#x27;", "'");
    expect(html).toContain("Le démon n'a pas répondu : HTTP 503");
  });

  test("wires the click: the button asks the daemon, its answer becomes the lines, the note dies with the batch", () => {
    // Without a browser, the wires of the click are read in the source, the way the motion test
    // reads them.
    const uiRoot = new URL("..", import.meta.url).pathname;
    const source = readFileSync(join(uiRoot, "src/components/ComputerUseFeed.tsx"), "utf8");
    // The button of the head calls the stop of the batch, and the stop asks the daemon.
    expect(source).toContain("<ComputerUseStopButton");
    expect(source).toContain("onStop={stopBatch}");
    expect(source).toContain("requestStopBatch(() => api.cancelComputerUse()");
    // What the daemon answers becomes the notes of the feed.
    expect(source).toContain('refused: () => setStopNote(s("computerUseStopRefused"))');
    expect(source).toContain("failed: (detail) => setStopNote(s(\"computerUseStopFailed\", { detail }))");
    // A stop the daemon kept needs no line: the events of the daemon will say it.
    expect(source).toContain("kept: () => undefined");
    // The note of a stop does not outlive its batch: a new running step, none running any more,
    // or a new batch starting wipes it.
    expect(source).toContain("const runningId = runningStep?.id ?? null;");
    expect(source).toMatch(/useEffect\(\(\) => \{\s*setStopNote\(null\);\s*\}, \[runningId\]\)/);
  });
});

describe("why a run stopped, in the language of the console", () => {
  const MODEL_TEXT = "Look at the screen again before going on.";
  const lineIn = (lang: UiLang) => (key: SettingsStringKey, vars?: Record<string, string | number>) =>
    str(lang, key, vars);

  test("a run stopped by the handover says it in French, with the text of the model below", () => {
    const html = renderFeed([
      step({
        id: "s1",
        status: "error",
        batchId: "b1",
        stopped: "owner",
        handover: "pointer",
        error: MODEL_TEXT,
        durationMs: 8,
      }),
    ]);
    expect(html).toContain("Arrêté : tu as repris la main (pointeur)");
    // The text of the model keeps under the line, in the secondary style of a detail.
    expect(html).toContain(MODEL_TEXT);
    expect(html).toContain(`<span class="cua-live-detail" title="${MODEL_TEXT}">`);
    expect(html.indexOf("Arrêté : tu as repris la main (pointeur)")).toBeLessThan(html.indexOf(MODEL_TEXT));
  });

  test("names what was taken: the keyboard, the mouse", () => {
    expect(stoppedStepLine(step({ status: "error", stopped: "owner", handover: "keyboard" }), lineIn("fr")))
      .toBe("Arrêté : tu as repris la main (clavier)");
    expect(stoppedStepLine(step({ status: "error", stopped: "owner", handover: "mouse" }), lineIn("fr")))
      .toBe("Arrêté : tu as repris la main (souris)");
  });

  test("a run stopped without a handover was the pointer", () => {
    expect(stoppedStepLine(step({ status: "error", stopped: "owner" }), lineIn("fr")))
      .toBe("Arrêté : tu as repris la main (pointeur)");
  });

  test("a screen that did not change says so, in French and in English", () => {
    expect(stoppedStepLine(step({ status: "error", stopped: "no_change" }), lineIn("fr")))
      .toBe("Arrêté : rien n'a changé à l'écran");
    expect(stoppedStepLine(step({ status: "error", stopped: "no_change" }), lineIn("en")))
      .toBe("Stopped: nothing changed on screen");
  });

  test("a run stopped on the request of the owner says so, in French and in English", () => {
    expect(stoppedStepLine(step({ status: "error", stopped: "cancelled" }), lineIn("fr")))
      .toBe("Arrêté : sur ta demande");
    expect(stoppedStepLine(step({ status: "error", stopped: "cancelled" }), lineIn("en")))
      .toBe("Stopped: at your request");
  });

  test("says the same in English, the handover included", () => {
    const html = renderFeed(
      [
        step({
          id: "s1",
          status: "error",
          batchId: "b1",
          stopped: "owner",
          handover: "pointer",
          error: MODEL_TEXT,
          durationMs: 8,
        }),
      ],
      "en",
    );
    expect(html).toContain("Stopped: you took over (pointer)");
    expect(html).not.toContain("Arrêté");
    expect(stoppedStepLine(step({ status: "error", stopped: "owner", handover: "keyboard" }), lineIn("en")))
      .toBe("Stopped: you took over (keyboard)");
    expect(stoppedStepLine(step({ status: "error", stopped: "owner", handover: "mouse" }), lineIn("en")))
      .toBe("Stopped: you took over (mouse)");
  });

  test("an ordinary failed step stays exactly as it was", () => {
    const html = renderFeed([
      step({ id: "s1", status: "error", error: "The click did not land", durationMs: 8 }),
    ]);
    expect(html).toContain(`<span class="cua-live-err" title="The click did not land">The click did not land</span>`);
    expect(html).not.toContain("Arrêté");
    expect(html).not.toContain("Stopped:");
    // Nothing stopped, no line helper needed.
    expect(stoppedStepLine(step({ status: "error", error: "boom" }), lineIn("fr"))).toBeNull();
  });
});
