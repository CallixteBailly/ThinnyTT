import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { SlimeStatePayload } from "@thinnytt/shared";
import { PhoneShell, type PhoneShellProps } from "../src/components/PhoneShell";
import type { UiLang } from "../src/i18n";

// The shell of the console of a phone: its three tabs, the three marks of its head, the badge of
// the Sessions tab, a page shown alone with its back control, and the words of the two languages.
// Mounted on a real DOM: a tab is chosen with a tap, and the back control answers a click.

// Bun runs the test files of the folder in one process: the DOM this file installs on the
// globals is saved and given back afterwards, so the files that run after it find the console
// without a window exactly as they expect it.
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

const win = new Window();
const doc = win.document;
globalAny.window = win;
globalAny.document = doc;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.HTMLIFrameElement = win.HTMLIFrameElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;

function slime(patch: Partial<SlimeStatePayload> = {}): SlimeStatePayload {
  return {
    mood: "idle",
    activeSessionCount: 0,
    runningCount: 0,
    pendingApprovalCount: 0,
    errorCount: 0,
    subtitle: "",
    status: null,
    activeSessions: [],
    pendingApprovals: [],
    ...patch,
  };
}

function props(patch: Partial<PhoneShellProps> = {}): PhoneShellProps {
  return {
    title: "ThinnyTT",
    slimeState: slime(),
    assistant: createElement("p", { className: "probe-assistant" }, "ASSISTANT-PANEL"),
    sessions: createElement("p", { className: "probe-sessions" }, "SESSIONS-PANEL"),
    tasks: createElement("p", { className: "probe-tasks" }, "TASKS-PANEL"),
    settings: createElement("p", { className: "probe-settings" }, "SETTINGS-PANEL"),
    lang: "fr",
    ...patch,
  };
}

function shell(patch: Partial<PhoneShellProps> = {}, lang: UiLang = "fr"): ReactElement {
  return createElement(PhoneShell, props({ ...patch, lang }));
}

async function withShell(
  node: ReactElement,
  fn: (container: HTMLElement, root: Root) => Promise<void> | void,
): Promise<void> {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);
  root.render(node);
  await new Promise((resolve) => setTimeout(resolve, 30));
  try {
    await fn(container, root);
  } finally {
    root.unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function click(container: HTMLElement, selector: string): void {
  const target = container.querySelector(selector);
  expect(target, selector).not.toBeNull();
  (target as HTMLElement).click();
}

async function tap(container: HTMLElement, selector: string): Promise<void> {
  click(container, selector);
  await new Promise((resolve) => setTimeout(resolve, 30));
}

describe("the shell of the phone", () => {
  test("draws the three tabs with the words of the console, in French", async () => {
    await withShell(shell(), (container) => {
      const html = container.innerHTML;
      expect(html.includes('role="tablist"')).toBe(true);
      expect((container.querySelectorAll('[role="tab"]').length)).toBe(3);
      expect(html.includes('role="tabpanel"')).toBe(true);
      const tabs = [...container.querySelectorAll('[role="tab"]')];
      expect(tabs.map((tab) => tab.querySelector(".phone-tab-word")?.textContent)).toEqual([
        "Assistant",
        "Sessions",
        "Tâches",
      ]);
      // Each tab carries its icon and the panel its label.
      for (const tab of tabs) expect(tab.querySelector("svg")).not.toBeNull();
      const panel = container.querySelector('[role="tabpanel"]');
      expect(panel?.getAttribute("aria-labelledby")).toBe(tabs[0]!.id);
      expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    });
  });

  test("shows the panel of the chosen tab and follows a tap", async () => {
    await withShell(shell(), async (container) => {
      expect(container.querySelector(".probe-assistant")).not.toBeNull();
      await tap(container, '[data-tab="sessions"]');
      expect(container.querySelector(".probe-sessions")).not.toBeNull();
      expect(container.querySelector(".probe-assistant")).toBeNull();
      const chosen = container.querySelector('[data-tab="sessions"]');
      expect(chosen?.getAttribute("aria-selected")).toBe("true");
      expect(chosen?.className.includes("is-on")).toBe(true);
      expect(container.querySelector('[role="tabpanel"]')?.getAttribute("aria-labelledby")).toBe(
        chosen?.id,
      );
      await tap(container, '[data-tab="tasks"]');
      expect(container.querySelector(".probe-tasks")).not.toBeNull();
    });
  });

  test("draws the three marks of the head with their counts", async () => {
    await withShell(
      shell({ slimeState: slime({ runningCount: 2, pendingApprovalCount: 1, errorCount: 3 }) }),
      (container) => {
        const marks = [...container.querySelectorAll(".phone-mark")];
        expect(marks.length).toBe(3);
        expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual([
          "2 en cours",
          "1 à valider",
          "3 en échec",
        ]);
        expect(marks.map((mark) => mark.textContent)).toEqual(["2", "1", "3"]);
        for (const mark of marks) expect(mark.className.includes("is-zero")).toBe(false);
      },
    );
  });

  test("keeps a mark at zero drawn dim, never hidden", async () => {
    await withShell(shell(), (container) => {
      const marks = [...container.querySelectorAll(".phone-mark")];
      expect(marks.length).toBe(3);
      expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual([
        "0 en cours",
        "0 à valider",
        "0 en échec",
      ]);
      for (const mark of marks) expect(mark.className.includes("is-zero")).toBe(true);
    });
  });

  test("the badge of the Sessions tab shows what asks for the owner", async () => {
    await withShell(shell({ slimeState: slime({ pendingApprovalCount: 2 }) }), (container) => {
      const tab = container.querySelector('[data-tab="sessions"]');
      const badge = tab?.querySelector(".phone-tab-badge");
      expect(badge).not.toBeNull();
      expect(badge!.textContent).toBe("2");
      // The reader reads the count in the name of the tab, never as a stray figure.
      expect(tab?.getAttribute("aria-label")).toBe("Sessions, 2 à valider");
      expect(badge!.getAttribute("aria-hidden")).toBe("true");
      // The other tabs wear no badge.
      expect(container.querySelector('[data-tab="assistant"] .phone-tab-badge')).toBeNull();
      expect(container.querySelector('[data-tab="tasks"] .phone-tab-badge')).toBeNull();
    });
    await withShell(shell(), (container) => {
      expect(container.querySelector(".phone-tab-badge")).toBeNull();
    });
  });

  test("the tab chosen carries a mark that is not a colour", async () => {
    await withShell(shell(), async (container) => {
      // A short bar under the word of the tab chosen, and it alone.
      const bar = container.querySelector('[data-tab="assistant"] .phone-tab-bar');
      expect(bar).not.toBeNull();
      expect(bar!.getAttribute("aria-hidden")).toBe("true");
      expect(container.querySelector('[data-tab="sessions"] .phone-tab-bar')).toBeNull();
      expect(container.querySelector('[data-tab="tasks"] .phone-tab-bar')).toBeNull();
      // A tap moves the bar with the choice.
      await tap(container, '[data-tab="tasks"]');
      expect(container.querySelector('[data-tab="tasks"] .phone-tab-bar')).not.toBeNull();
      expect(container.querySelector('[data-tab="assistant"] .phone-tab-bar')).toBeNull();
    });
  });

  test("a count that asks for the owner is announced politely, once, and silence keeps", async () => {
    await withShell(
      shell({ slimeState: slime({ pendingApprovalCount: 2 }) }),
      (container) => {
        const live = container.querySelector('[role="status"]');
        expect(live).not.toBeNull();
        expect(live!.textContent).toBe("2 à valider");
      },
    );
    await withShell(shell(), (container) => {
      const live = container.querySelector('[role="status"]');
      expect(live).not.toBeNull();
      expect(live!.textContent).toBe("");
    });
  });

  test("shows a page alone, and its back control calls what it was given", async () => {
    let closed = 0;
    const page = createElement("p", { className: "probe-page" }, "THE-PAGE");
    await withShell(shell({ page, onClosePage: () => (closed += 1) }), async (container) => {
      const html = container.innerHTML;
      expect(html.includes("THE-PAGE")).toBe(true);
      // The page is alone: no tab bar, no panel of a tab under it.
      expect(html.includes('role="tablist"')).toBe(false);
      expect(container.querySelector(".probe-assistant")).toBeNull();
      expect(container.querySelector(".probe-sessions")).toBeNull();
      expect(container.querySelector(".probe-tasks")).toBeNull();
      expect(closed).toBe(0);
      // The back control says what it returns to, when the caller names it.
      expect(container.querySelector(".phone-back")!.getAttribute("aria-label")).toBe("Retour");
      await tap(container, ".phone-back");
      expect(closed).toBe(1);
    });
    await withShell(
      shell({ page, onClosePage: () => (closed += 1), backLabel: "Retour : Delta" }),
      async (container) => {
        expect(container.querySelector(".phone-back")!.getAttribute("aria-label")).toBe(
          "Retour : Delta",
        );
        // The visible word keeps its own: "Retour" reads in the name.
        expect(container.querySelector(".phone-back")!.textContent).toContain("Retour");
      },
    );
  });

  test("the button of the settings calls what it was given and shows the settings alone", async () => {
    let opened = 0;
    await withShell(shell({ onOpenSettings: () => (opened += 1) }), async (container) => {
      await tap(container, ".phone-settings-btn");
      expect(opened).toBe(1);
      expect(container.querySelector(".probe-settings")).not.toBeNull();
      // The settings are a page: the tab bar steps aside, the back control returns.
      expect(container.innerHTML.includes('role="tablist"')).toBe(false);
      await tap(container, ".phone-back");
      expect(container.querySelector(".probe-settings")).toBeNull();
      expect(container.innerHTML.includes('role="tablist"')).toBe(true);
      expect(opened).toBe(1);
    });
  });

  test("speaks English too", async () => {
    await withShell(
      shell({ slimeState: slime({ runningCount: 2, pendingApprovalCount: 1 }) }, "en"),
      (container) => {
        const tabs = [...container.querySelectorAll('[role="tab"]')];
        expect(tabs.map((tab) => tab.querySelector(".phone-tab-word")?.textContent)).toEqual([
          "Assistant",
          "Sessions",
          "Tasks",
        ]);
        const marks = [...container.querySelectorAll(".phone-mark")];
        expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual([
          "2 running",
          "1 awaiting approval",
          "0 failed",
        ]);
        expect(container.querySelector(".phone-settings-btn")?.getAttribute("aria-label")).toBe("Settings");
        expect(container.querySelector(".phone-tab-badge")?.textContent).toBe("1");
      },
    );
    // The back control is there as soon as a page is shown; its word reads in English.
    await withShell(shell({ page: createElement("p", null, "P") }, "en"), (container) => {
      expect(container.querySelector(".phone-back")?.textContent).toBe("Back");
    });
  });
});
