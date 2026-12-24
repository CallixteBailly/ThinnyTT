import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SettingsNav, type SettingsTab } from "../src/components/SettingsPanel";
import { LangProvider } from "../src/i18n";

// The column of the settings, mounted on a real DOM as the console holds it. The keys of its
// list are read by the reconciler alone: a markup written without a browser says nothing of two
// keys alike, and it is the reconciler that told the browser a heading and a page shared one.

// Bun runs the test files of the folder in one process: the DOM this file installs on the
// globals is saved and given back afterwards, so the files that run after it find the console
// without a window exactly as they expect it.
const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];

const win = new Window();
const doc = win.document;
globalAny.window = win;
globalAny.document = doc;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;
globalAny.getComputedStyle = win.getComputedStyle.bind(win);

let root: Root | null = null;

afterAll(async () => {
  root?.unmount();
  root = null;
  // The reconciler still owes a task after the unmount: it must find the DOM it was given.
  await new Promise((resolve) => setTimeout(resolve, 40));
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

const column = (open: SettingsTab): ReactNode =>
  createElement(
    LangProvider,
    { lang: "fr" },
    createElement(SettingsNav, { open, query: "", attention: () => null, onOpen: () => undefined, onQuery: () => undefined }),
  );

/** Waits until the page `open` is the one the column marks as open: the reconciler commits a task later. */
async function settled(host: HTMLElement, open: SettingsTab): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (host.querySelector(`#settings-tab-${open}[aria-current="page"]`)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("the column did not show its open page");
}

describe("the column of the settings, mounted", () => {
  test("gives a heading and a page of the same name two keys of their own, through a change of page", async () => {
    const said: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      said.push(args.map(String).join(" "));
    };
    const host = doc.createElement("div");
    doc.body.appendChild(host);
    try {
      root = createRoot(host);
      root.render(column("general"));
      await settled(host, "general");
      // The group of the agents and its page are both named "agents": opened, the two meet in one list.
      root.render(column("agents"));
      await settled(host, "agents");
      root.render(column("usage"));
      await settled(host, "usage");
    } finally {
      console.error = original;
    }
    expect(host.querySelectorAll(".settings-tab")).toHaveLength(19);
    expect(host.querySelectorAll(".settings-nav-heading")).toHaveLength(4);
    expect(host.querySelector('[aria-current="page"]')?.id).toBe("settings-tab-usage");
    expect(said.filter((line) => line.includes("same key"))).toEqual([]);
  });
});
