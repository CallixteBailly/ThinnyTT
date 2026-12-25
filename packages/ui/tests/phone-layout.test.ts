import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { PHONE_LAYOUT_MAX_WIDTH, PHONE_LAYOUT_QUERY, usePhoneLayout } from "../src/phoneLayout";

// The switch of the phone layout: true under 640 px of window, false at and above it, following
// a change of the width, and false where matchMedia does not exist (a test, a server). Mounted
// on a real DOM, since the hook follows the width through a listener of the media query.

// Bun runs the test files of the folder in one process: the DOM this file installs on the
// globals is saved and given back afterwards, so the files that run after it find the console
// without a window exactly as they expect it.
const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "Element", "Node"];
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

const win = new Window();
const doc = win.document;
globalAny.window = win;
globalAny.document = doc;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;

/** One false matchMedia whose answer the tests set and whose listeners they hold. */
type ChangeListener = (event: { matches: boolean }) => void;
const listeners = new Set<ChangeListener>();
const media = { matches: false };
let lastQuery = "";
const falseMatchMedia = ((query: string) => {
  lastQuery = query;
  return {
    matches: media.matches,
    addEventListener: (_type: string, listener: ChangeListener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: ChangeListener) => {
      listeners.delete(listener);
    },
  };
}) as unknown as typeof window.matchMedia;
win.matchMedia = falseMatchMedia;

/** One change of the width: the answer flips and the listeners are told. */
function setMatches(next: boolean): void {
  media.matches = next;
  for (const listener of listeners) listener({ matches: next });
}

/** The hook under test, drawn into one span the tests read. */
const Probe = (): React.ReactElement =>
  createElement("span", { "data-phone": String(usePhoneLayout()) });

async function mountProbe(): Promise<{
  root: Root;
  container: HTMLElement;
  read: () => string;
}> {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);
  root.render(createElement(Probe));
  await new Promise((resolve) => setTimeout(resolve, 30));
  return {
    root,
    container,
    read: () => container.querySelector("span")?.getAttribute("data-phone") ?? "",
  };
}

describe("the switch of the phone layout", () => {
  test("names its limit and its query", () => {
    expect(PHONE_LAYOUT_MAX_WIDTH).toBe(640);
    expect(PHONE_LAYOUT_QUERY).toBe("(max-width: 639px)");
  });

  test("answers false where there is no window at all (a server)", () => {
    const saved = globalAny.window;
    delete globalAny.window;
    try {
      const html = renderToStaticMarkup(createElement(Probe));
      expect(html).toContain('data-phone="false"');
    } finally {
      globalAny.window = saved;
    }
  });

  test("answers false where matchMedia does not exist (a test)", async () => {
    win.matchMedia = undefined as unknown as typeof window.matchMedia;
    try {
      const { root, read } = await mountProbe();
      expect(read()).toBe("false");
      root.unmount();
    } finally {
      win.matchMedia = falseMatchMedia;
    }
  });

  test("is true under the limit and at it, false at and above 640", async () => {
    const widths: ReadonlyArray<readonly [width: number, expected: boolean]> = [
      [500, true],
      [639, true],
      [640, false],
      [900, false],
    ];
    for (const [width, expected] of widths) {
      media.matches = expected;
      const { root, read } = await mountProbe();
      expect(read(), String(width) + " px").toBe(String(expected));
      root.unmount();
    }
    expect(lastQuery).toBe(PHONE_LAYOUT_QUERY);
  });

  test("follows a change of the width", async () => {
    media.matches = true;
    const { root, container, read } = await mountProbe();
    expect(read()).toBe("true");
    setMatches(false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(read()).toBe("false");
    setMatches(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(read()).toBe("true");
    // One probe on the page: the hook drew no second element.
    expect(container.querySelectorAll("span").length).toBe(1);
    root.unmount();
  });

  test("stops listening when it unmounts", async () => {
    media.matches = false;
    const before = listeners.size;
    const { root } = await mountProbe();
    expect(listeners.size).toBe(before + 1);
    root.unmount();
    expect(listeners.size).toBe(before);
  });

  test("keeps the sheet of the phone under its shell and inside its media query", () => {
    // The console of the Mac must not change by one pixel: every rule of phone.css is written
    // under .phone-shell, inside one media query that a window of the Mac never meets.
    const source = readFileSync(new URL("../src/phone.css", import.meta.url), "utf8");
    const body = source.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    expect(body.startsWith("@media (max-width: 639px) {")).toBe(true);
    expect(body.endsWith("}")).toBe(true);
    const inner = body.slice("@media (max-width: 639px) {".length, -1);
    const selectors = [...inner.matchAll(/([^{}]+)\{/g)].map((match) => match[1]!.trim());
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      expect(selector.startsWith(".phone-shell"), selector).toBe(true);
    }
  });

  test("declares the query the constant builds: the limit lives in one place", () => {
    // The 639 of the sheet and the PHONE_LAYOUT_MAX_WIDTH of phoneLayout.ts are one number held
    // in two files: the query the constant builds is the one the sheet declares, so changing the
    // constant alone turns this test red instead of leaving the sheet behind.
    const source = readFileSync(new URL("../src/phone.css", import.meta.url), "utf8");
    expect(source).toContain(`@media ${PHONE_LAYOUT_QUERY}`);
  });
});
