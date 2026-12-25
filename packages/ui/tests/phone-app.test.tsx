import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DEFAULT_SETTINGS, EXPERT_MODE_AVAILABLE, buildSlimeState } from "@thinnytt/shared";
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

/** Waits until the selector is in the page, for the state that travels through the fetch stub. */
async function waitForSelector(container: HTMLElement, selector: string, timeoutMs = 1500): Promise<Element | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = container.querySelector(selector);
    if (found) return found;
    if (Date.now() > deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function waitForGone(container: HTMLElement, selector: string, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (container.querySelector(selector) !== null && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

// The console fed by a daemon of rehearsal: the fetch of the page is held by the test, which
// answers the routes the console reads with one project, one session at rest, and nothing else.
// No process listens on the base of the page, and no daemon of this machine is ever asked.
const PROJECT = { id: "p1", name: "Delta", path: "/tmp/delta", defaultAgent: "zcode" };
const SESSION = {
  id: "s1",
  projectId: "p1",
  projectName: "Delta",
  agentType: "zcode",
  nativeSessionId: "native-s1",
  cwd: "/tmp/delta",
  worktreePath: null,
  title: "Refonte du tableau",
  status: "completed",
  origin: "discovered",
  lastSummary: "",
  closedAt: null,
  archivedAt: null,
  missionId: null,
  createdAt: "2026-12-18T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
  lastActivityAt: "2026-12-18T10:00:00.000Z",
  statusSince: "2026-12-18T10:00:00.000Z",
};

function stubDaemonFetch(): () => void {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const respond = (input: RequestInfo | URL): Response => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/state")) {
      return json({
        projects: [PROJECT],
        sessions: [SESSION],
        approvals: [],
        missions: [],
        assistantMessages: [],
        settings: DEFAULT_SETTINGS,
        slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
        agents: [],
        computerUseSteps: [],
        schedules: [],
      });
    }
    if (url.includes("/api/commands")) return json({ commands: [] });
    if (url.includes("/api/skills/base")) return json({ skills: [], sources: [] });
    if (url.includes("/api/sessions/s1")) {
      return json({ session: SESSION, messages: [], diff: "", gitBranch: null, goal: null, subagents: [], parent: null });
    }
    if (url.includes("/journal")) {
      return json({ journal: { running: [], waiting: [], done: [], moreDone: 0, memoryNotes: 0 } });
    }
    // Every other read (the report of the usage, the servers of a folder) fails like a read of a
    // view the console keeps empty: the pages draw their empty state.
    return new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } });
  };
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => respond(input)) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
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

describe("the worker of the push messages", () => {
  test("the layout of the phone alone registers it, on a secure page alone, and the Mac registers none", async () => {
    const registered: string[] = [];
    Object.defineProperty(win.navigator, "serviceWorker", {
      value: {
        register: (scriptURL: string | URL) => {
          registered.push(String(scriptURL));
          return Promise.resolve({});
        },
      },
      configurable: true,
    });
    Object.defineProperty(win, "isSecureContext", { value: true, configurable: true });
    // A paired phone: the token the page of pairing keeps in the local storage.
    win.localStorage.setItem("thinnytt_device_token", "tdv_test-token");
    try {
      const phone = await renderApp(true);
      try {
        // The registration happens in an effect: a moment lets it land.
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(registered).toEqual(["/sw.js"]);
      } finally {
        await closeApp(phone.root, phone.container);
      }
      // The same window wide again: the shell of the Mac draws, and no worker is registered.
      const mac = await renderApp(false);
      try {
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(registered).toEqual(["/sw.js"]);
      } finally {
        await closeApp(mac.root, mac.container);
      }
    } finally {
      win.localStorage.removeItem("thinnytt_device_token");
    }
  });
});

describe("the pages of the phone, fed by a daemon of rehearsal", () => {
  test("a tap opens the project of the session as a page, and the back control returns to the session", async () => {
    const restore = stubDaemonFetch();
    const { container, root } = await renderApp(true);
    try {
      // The session of the rehearsal stands in the tab Sessions; a tap opens its page.
      await tap(container, '[data-tab="sessions"]');
      await tap(container, ".phone-row-main");
      expect(await waitForSelector(container, ".session-page")).not.toBeNull();
      // The project is a control on the phone, and it opens the project as a page: its journal,
      // and the head that names it.
      await tap(container, ".session-project");
      expect(await waitForSelector(container, ".phone-page .journal")).not.toBeNull();
      expect(container.querySelector(".phone-title")!.textContent).toBe("Delta");
      // The back control of the head closes the project alone: the session page comes back.
      await tap(container, ".phone-back");
      await waitForGone(container, ".phone-page .journal");
      expect(container.querySelector(".session-page")).not.toBeNull();
      expect(container.querySelector(".phone-page .journal")).toBeNull();
    } finally {
      await closeApp(root, container);
      restore();
    }
  });

  test("the entry of the usage opens its page, and the back control returns to the settings", async () => {
    const restore = stubDaemonFetch();
    const { container, root } = await renderApp(true);
    try {
      await tap(container, ".phone-settings-btn");
      expect(await waitForSelector(container, ".phone-settings")).not.toBeNull();
      // The row is drawn at rest, at the end of the column, under its word.
      expect(container.querySelector(".phone-more-title")!.textContent).toBe("Voir aussi");
      await tap(container, ".phone-more-entry");
      expect(await waitForSelector(container, ".phone-page .nod-page")).not.toBeNull();
      // The back control closes the report: the settings come back under the same head.
      await tap(container, ".phone-back");
      await waitForGone(container, ".phone-page .nod-page");
      expect(container.querySelector(".phone-settings")).not.toBeNull();
    } finally {
      await closeApp(root, container);
      restore();
    }
  });
});

async function tap(container: HTMLElement, selector: string): Promise<void> {
  const target = container.querySelector(selector);
  expect(target, selector).not.toBeNull();
  (target as HTMLElement).click();
  await new Promise((resolve) => setTimeout(resolve, 30));
}
