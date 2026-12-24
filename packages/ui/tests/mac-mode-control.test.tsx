import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { DEFAULT_SETTINGS, type ComputerUseMode, type ThinnySettings } from "@thinnytt/shared";
import { MacControlPane } from "../src/components/settings/MacControlPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider } from "../src/i18n";

// The mode of Computer Use on the page Contrôle du Mac: a segmented control of three segments,
// between the main switch and the switch of confirmation, the line that says what each mode
// does, the line on the target marker, and the sentence the switch of confirmation carries.
// Rendered once without a browser, then mounted on a real DOM for the click, as the mounted
// tests of the folder do.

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

function plain(html: string): string {
  return html.replaceAll("&#x27;", "'").replaceAll("&quot;", "\"");
}

function bagWith(settings: Partial<ThinnySettings>, change?: SettingsBag["change"]): SettingsBag {
  return {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    agents: [],
    change: change ?? (async () => true),
    status: { catalog: null, assistantKeySaved: false, computerUse: null, byok: null },
    setAssistantKeySaved: () => undefined,
    setComputerUse: () => undefined,
    setByok: () => undefined,
  };
}

function renderPane(options: { lang?: "fr" | "en"; mode?: ComputerUseMode } = {}): string {
  const bag = bagWith(options.mode ? { computerUseMode: options.mode } : {});
  const element: ReactElement = createElement(MacControlPane, null);
  return plain(
    renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: options.lang ?? "fr" },
        createElement(SettingsProvider, { value: bag }, element),
      ),
    ),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function mounted(fn: (container: HTMLElement, root: Root) => Promise<void>): Promise<void> {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);
  try {
    await fn(container, root);
  } finally {
    root.unmount();
    container.remove();
    await sleep(10);
  }
}

describe("the mode of Computer Use on the page Contrôle du Mac", () => {
  test("shows the three segments in French, the one of the setting selected", () => {
    const html = renderPane({ mode: "dry_run" });
    expect(html).toContain("Mode de contrôle");
    expect(html).toContain(">Normal</button>");
    expect(html).toContain(">Essai</button>");
    expect(html).toContain(">Guide</button>");
    // The segment of the setting carries the open state, the two others do not.
    expect(html).toContain('class="seg-btn is-on" aria-pressed="true">Essai</button>');
    expect(html).not.toContain('aria-pressed="true">Normal</button>');
    expect(html).not.toContain('aria-pressed="true">Guide</button>');
  });

  test("keeps the segments in the order of the modes: live, dry run, guide", () => {
    const html = renderPane({ mode: "guide" });
    const atNormal = html.indexOf(">Normal</button>");
    const atDry = html.indexOf(">Essai</button>");
    const atGuide = html.indexOf(">Guide</button>");
    expect(atNormal).toBeGreaterThan(-1);
    expect(atDry).toBeGreaterThan(atNormal);
    expect(atGuide).toBeGreaterThan(atDry);
    expect(html).toContain('aria-pressed="true">Guide</button>');
  });

  test("says its words in English, the segment of the setting selected", () => {
    const html = renderPane({ lang: "en", mode: "live" });
    expect(html).toContain(">Live</button>");
    expect(html).toContain(">Dry run</button>");
    expect(html).toContain(">Guide</button>");
    expect(html).toContain('aria-pressed="true">Live</button>');
    expect(html).not.toContain('aria-pressed="true">Guide</button>');
  });

  test("says what each mode does, on a line under the control", () => {
    const html = renderPane();
    expect(
      html.includes(
        "Le mode Essai montre la cible sans agir. Le mode Guide pointe, entoure et flèche sans jamais cliquer.",
      ),
    ).toBe(true);
  });

  test("says when the target of a click shows, on a line of its own", () => {
    const html = renderPane();
    expect(html.includes("Avant chaque clic, une cible s'affiche 0,9 s à l'endroit visé.")).toBe(true);
    expect(
      renderPane({ lang: "en" }).includes("Before each click, a target shows for 0.9 s where it lands."),
    ).toBe(true);
  });

  test("the switch of confirmation says what a risky action waits for, and each action of the built-in agent", () => {
    const html = renderPane();
    expect(
      html.includes(
        "Les actions jugées risquées (envoi, suppression, paiement, identifiant) attendent ton accord, et chaque action de l'agent intégré sur l'écran aussi (ouvrir, cliquer, déplacer, défiler, taper, appuyer sur une touche). Un refus n'est jamais exécuté.",
      ),
    ).toBe(true);
    expect(
      renderPane({ lang: "en" }).includes(
        "Actions judged risky (send, delete, payment, sign-in) wait for your agreement, and so does each action on the screen of the built-in agent (open, click, move, scroll, type, press a key). A refusal is never run.",
      ),
    ).toBe(true);
  });

  test("a click on a segment saves the mode of Computer Use", async () => {
    const saved: Array<Partial<ThinnySettings>> = [];
    await mounted(async (container, root) => {
      root.render(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(
            SettingsProvider,
            { value: bagWith({ computerUseMode: "live" }, async (patch) => {
              saved.push(patch);
              return true;
            }) },
            createElement(MacControlPane, null),
          ),
        ),
      );
      await sleep(30);
      const segments = Array.from(container.querySelectorAll(".seg-btn"));
      expect(segments.map((button) => button.textContent)).toEqual(["Normal", "Essai", "Guide"]);
      const guide = segments.find((button) => button.textContent === "Guide");
      expect(guide).toBeDefined();
      (guide as HTMLElement).click();
      await sleep(30);
      expect(saved).toEqual([{ computerUseMode: "guide" }]);

      const dry = segments.find((button) => button.textContent === "Essai");
      (dry as HTMLElement).click();
      await sleep(30);
      expect(saved).toEqual([{ computerUseMode: "guide" }, { computerUseMode: "dry_run" }]);
    });
  });
});
