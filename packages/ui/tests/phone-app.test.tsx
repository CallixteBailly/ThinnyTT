import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EXPERT_MODE_AVAILABLE } from "@thinnytt/shared";
import { PHONE_LAYOUT_QUERY } from "../src/phoneLayout";
import { App } from "../src/App";

// The console drawn by the app component itself: under the limit of the phone it holds the shell
// of the phone, whatever the experience resolves to; above the limit it holds one of the two
// shells of the Mac, and never the phone. Mounted on a real DOM: the App talks to its daemon
// through a base no process listens on, so the state stays the initial one and no console of
// this machine is ever asked.

const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "HTMLIFrameElement", "Element", "Node"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];

afterAll(async () => {
  // The work React scheduled is let out before the globals go back: a callback of the scheduler
  // that fired after them would find no window and fall.
  await new Promise((resolve) => setTimeout(resolve, 50));
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

const win = new Window({ url: "http://127.0.0.1:1/" });
const doc = win.document;
globalAny.window = win;
globalAny.document = doc;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.HTMLIFrameElement = win.HTMLIFrameElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;

/**
 * A media query list that answers only for the query of the phone layout: the answer is the one
 * the test holds, and the change listener it offers is the one the switch of the layout follows.
 */
function stubMatchMedia(matches: boolean): void {
  win.matchMedia = ((query: string) => {
    const listeners = new Set<(event: { matches: boolean }) => void>();
    return {
      matches: query === PHONE_LAYOUT_QUERY ? matches : false,
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
      addListener: (listener: (event: { matches: boolean }) => void) => listeners.add(listener),
      removeListener: (listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
      dispatchEvent: () => true,
    };
  }) as unknown as typeof win.matchMedia;
}

async function renderApp(matches: boolean): Promise<{ container: HTMLElement; root: Root }> {
  stubMatchMedia(matches);
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);
  root.render(createElement(App));
  // The first paint and the effects that fail to reach the daemon have settled.
  await new Promise((resolve) => setTimeout(resolve, 120));
  return { container, root };
}

async function closeApp(root: Root, container: HTMLElement): Promise<void> {
  root.unmount();
  await new Promise((resolve) => setTimeout(resolve, 20));
  container.remove();
}

describe("the console under the limit of the phone", () => {
  test("the shell of the phone is drawn, and neither shell of the Mac", async () => {
    const { container, root } = await renderApp(true);
    try {
      expect(container.querySelector(".phone-shell")).not.toBeNull();
      expect(container.querySelector(".nod-shell")).toBeNull();
      expect(container.querySelector(".app-shell")).toBeNull();
      // The three panels are in it, the assistant with its thread and its composer.
      expect(container.querySelector(".phone-assistant")).not.toBeNull();
      expect(container.querySelector(".composer")).not.toBeNull();
      expect(container.innerHTML.includes('role="tablist"')).toBe(true);
    } finally {
      await closeApp(root, container);
    }
  });

  test("the choice stands above the experience modes, in the source as in the draw", async () => {
    const { container, root } = await renderApp(true);
    try {
      // The Expert is closed in this build: whatever the settings kept, the mode resolves to the
      // Simple. The rule the App holds must not depend on it: the phone branch is read before
      // the split of the modes.
      expect(EXPERT_MODE_AVAILABLE).toBe(false);
      expect(container.querySelector(".phone-shell")).not.toBeNull();
      const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
      expect(source).toContain("phoneNode ?? (experienceMode === \"simple\"");
    } finally {
      await closeApp(root, container);
    }
  });
});

describe("the console above the limit", () => {
  test("one of the two shells of the Mac is drawn, and never the phone", async () => {
    const { container, root } = await renderApp(false);
    try {
      expect(container.querySelector(".phone-shell")).toBeNull();
      // The Expert is closed: the Simple is the shell that answers.
      expect(container.querySelector(".nod-shell")).not.toBeNull();
    } finally {
      await closeApp(root, container);
    }
  });
});
