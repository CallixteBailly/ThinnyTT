import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { VoiceLatencyReport } from "@thinnytt/shared";
import { api } from "../src/api";
import { VoiceLatencyCard } from "../src/components/settings/VoicePane";
import { LangProvider } from "../src/i18n";

// The card of the clocks at the end of the tab Voix: three rows by way the request began, four
// columns of "p50 / p95" in ms, the count of each row, the line that says what is measured and
// since when, the empty state, and the line on the tap and the hold. Mounted on a real DOM, the
// read of the route given by a stand-in of the api, as the mounted tests of the folder do.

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

const originalGetVoiceLatency = api.getVoiceLatency;

function stat(p50: number, p95: number): { p50: number; p95: number; n: number } {
  return { p50, p95, n: 12 };
}

/** A report of three groups: a live shortcut, a shortcut at the commit, and a turn of the assistant. */
const REPORT: VoiceLatencyReport = {
  groups: [
    {
      group: "shortcut_live",
      count: 12,
      clocks: { feedback: stat(20, 60), action: stat(35, 90), answer: stat(48, 120), done: stat(120, 300) },
    },
    {
      group: "shortcut",
      count: 4,
      // No feedback clock: a shortcut at the commit begins after the end of speech.
      clocks: { action: stat(60, 150), done: stat(200, 500) },
    },
    {
      group: "turn",
      count: 6,
      clocks: { feedback: stat(180, 400), answer: stat(900, 2400), done: stat(1500, 3800) },
    },
  ],
  generatedAt: "2026-12-24T09:30:00.000Z",
  ignored: 3,
  since: "2026-12-17T09:30:00.000Z",
};

/** The same shape, with the three groups empty: nothing was measured yet. */
const EMPTY_REPORT: VoiceLatencyReport = {
  groups: [
    { group: "shortcut_live", count: 0, clocks: {} },
    { group: "shortcut", count: 0, clocks: {} },
    { group: "turn", count: 0, clocks: {} },
  ],
  generatedAt: "2026-12-24T09:30:00.000Z",
  ignored: 0,
  since: null,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function mounted(
  fn: (container: HTMLElement, root: Root) => Promise<void>,
  lang: "fr" | "en" = "fr",
): Promise<void> {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);
  try {
    root.render(createElement(LangProvider, { lang }, createElement(VoiceLatencyCard, null)));
    // The card draws nothing before the daemon answered: the page is read again until it drew
    // something, so no assertion depends on the speed of the machine.
    for (let attempt = 0; attempt < 200 && container.innerHTML === ""; attempt += 1) {
      await sleep(10);
    }
    await fn(container, root);
  } finally {
    root.unmount();
    container.remove();
    await sleep(10);
  }
}

describe("the card of the clocks on the tab Voix", () => {
  test("shows the three rows in order, with the count of each", async () => {
    api.getVoiceLatency = async () => REPORT;
    try {
      await mounted((container) => {
        const html = container.innerHTML;
        const atLive = html.indexOf("Raccourci pendant la parole");
        const atShortcut = html.indexOf("Raccourci en fin de phrase");
        const atTurn = html.indexOf("Réponse de l'assistant");
        expect(atLive).toBeGreaterThan(-1);
        expect(atShortcut).toBeGreaterThan(atLive);
        expect(atTurn).toBeGreaterThan(atShortcut);
        expect(html).toContain("n = 12");
        expect(html).toContain("n = 4");
        expect(html).toContain("n = 6");
      });
    } finally {
      api.getVoiceLatency = originalGetVoiceLatency;
    }
  });

  test("shows the four columns, each cell p50 / p95 in ms or a dash when the clock is absent", async () => {
    api.getVoiceLatency = async () => REPORT;
    try {
      await mounted((container) => {
        const html = container.innerHTML;
        expect(html).toContain("Retour");
        expect(html).toContain("Première action");
        expect(html).toContain("Première réponse");
        expect(html).toContain("Fin");
        expect(html).toContain("20 / 60");
        expect(html).toContain("35 / 90");
        expect(html).toContain("48 / 120");
        expect(html).toContain("900 / 2400");
        // The shortcut at the commit has no feedback clock: a dash stands in its cell.
        expect(html).toContain("-");
        // The rows of the table carry tabular figures through the type of the console.
        expect(html).toContain("<table");
      });
    } finally {
      api.getVoiceLatency = originalGetVoiceLatency;
    }
  });

  test("says what is measured and since when", async () => {
    api.getVoiceLatency = async () => REPORT;
    try {
      await mounted((container) => {
        const html = container.innerHTML.replaceAll("&#x27;", "'");
        expect(
          html.includes(
            "Depuis la fin de ta dernière parole, en millisecondes, médiane et 95 % des 7 derniers jours.",
          ),
        ).toBe(true);
        // The date the oldest kept request started: the year stands in the sentence.
        expect(html).toContain("2026");
      });
    } finally {
      api.getVoiceLatency = originalGetVoiceLatency;
    }
  });

  test("says the words of the table in English too", async () => {
    api.getVoiceLatency = async () => REPORT;
    try {
      await mounted(
        (container) => {
          const html = container.innerHTML;
          expect(html).toContain("Shortcut while speaking");
          expect(html).toContain("Shortcut at the end");
          expect(html).toContain("Assistant reply");
          expect(html).toContain("Feedback");
          expect(html).toContain("First action");
          expect(html).toContain("First reply");
          expect(html).toContain("End");
          expect(
            html.includes("From the end of your last word, in milliseconds, median and 95 % of the last 7 days."),
          ).toBe(true);
        },
        "en",
      );
    } finally {
      api.getVoiceLatency = originalGetVoiceLatency;
    }
  });

  test("says nothing was measured when the three groups count 0", async () => {
    api.getVoiceLatency = async () => EMPTY_REPORT;
    try {
      await mounted((container) => {
        const html = container.innerHTML;
        expect(html).toContain("Aucune mesure pour l'instant.");
        expect(html).not.toContain("<table");
      });
    } finally {
      api.getVoiceLatency = originalGetVoiceLatency;
    }
  });

  test("says the same when the route does not answer", async () => {
    api.getVoiceLatency = async () => {
      throw new Error("HTTP 404");
    };
    try {
      await mounted((container) => {
        expect(container.innerHTML).toContain("Aucune mesure pour l'instant.");
      });
    } finally {
      api.getVoiceLatency = originalGetVoiceLatency;
    }
  });

  test("says how the tap and the hold send a request", async () => {
    api.getVoiceLatency = async () => REPORT;
    try {
      await mounted((container) => {
        expect(
          container.innerHTML.includes(
            "Option+Espace : un appui bref puis 1,2 s de silence, ou maintiens la touche et relâche pour envoyer.",
          ),
        ).toBe(true);
      });
    } finally {
      api.getVoiceLatency = originalGetVoiceLatency;
    }
  });

  test("says the tap and the hold in English too", async () => {
    api.getVoiceLatency = async () => REPORT;
    try {
      await mounted(
        (container) => {
          expect(
            container.innerHTML.includes(
              "Option+Space: a short tap then 1.2 s of silence, or hold the key and release to send.",
            ),
          ).toBe(true);
        },
        "en",
      );
    } finally {
      api.getVoiceLatency = originalGetVoiceLatency;
    }
  });
});
