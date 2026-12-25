import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildSlimeState,
  DEFAULT_SETTINGS,
  READINESS_CHECK_IDS,
  readinessSentence,
  type AssistantMessage,
  type ReadinessCheck,
  type ReadinessCheckId,
  type ReadinessCheckState,
  type ReadinessFix,
  type ReadinessReport,
} from "@thinnytt/shared";
import { api, openSystemSettingsPage } from "../src/api";
import { AssistantThread } from "../src/components/AssistantThread";
import { SimpleWorkspace } from "../src/components/SimpleWorkspace";
import { SettingsPanel, SETTINGS_TABS, tabAttention, type SettingsTab } from "../src/components/SettingsPanel";
import {
  ReadinessNotice,
  ReadinessPane,
  setReadinessReport,
  useReadiness,
} from "../src/components/settings/ReadinessPane";
import { searchSettings } from "../src/components/settings/settingsNav";
import { LangProvider } from "../src/i18n";

// The page of readiness (the pane, the notice and the button of the thread), read without a
// daemon: the report is given through the store the event `readiness.updated` feeds. A few
// tests mount on a real DOM to click the buttons, as live-line-mounted.test.tsx does.

// Bun runs the test files of the folder in one process: the DOM this file installs on the
// globals is saved and given back afterwards.
const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "HTMLIFrameElement", "Element", "Node", "getComputedStyle"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];

afterAll(() => {
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
  api.getReadiness = originalGetReadiness;
  globalThis.fetch = originalFetch;
  // The store is a module of the console: the files that run after this one find it empty.
  setReadinessReport(null);
});

const win = new Window({ url: "http://127.0.0.1:5173/" });
const doc = win.document;
globalAny.window = win;
globalAny.document = doc;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.HTMLIFrameElement = win.HTMLIFrameElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;
globalAny.getComputedStyle = win.getComputedStyle.bind(win);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A page of System Settings, as the daemon names it for its four permissions. */
const PAGE = (what: string): string => `x-apple.systempreferences:com.apple.preference.security?Privacy_${what}`;

function check(id: ReadinessCheckId, state: ReadinessCheckState, fix: ReadinessFix): ReadinessCheck {
  return { id, state, fix };
}

function reportOf(checks: ReadinessCheck[]): ReadinessReport {
  return {
    checkedAt: "2026-12-24T09:30:00.000Z",
    ok: checks.every((item) => item.state !== "problem"),
    checks,
    shell: true,
  };
}

/** Eight checks in the order of the report, with two problems: a permission and the key. */
const TWO_PROBLEMS = reportOf([
  check("screen_recording", "ok", { kind: "system_settings", url: PAGE("ScreenCapture") }),
  check("accessibility", "problem", { kind: "system_settings", url: PAGE("Accessibility") }),
  check("microphone", "ok", { kind: "system_settings", url: PAGE("Microphone") }),
  check("speech_recognition", "ok", { kind: "system_settings", url: PAGE("SpeechRecognition") }),
  check("assistant_key", "problem", { kind: "assistant" }),
  check("helper", "ok", { kind: "mac" }),
  check("shell_link", "ok", { kind: "mac" }),
  check("way_to_talk", "optional", { kind: "voice" }),
]);

const ALL_OK = reportOf(
  READINESS_CHECK_IDS.map((id) => check(id, "ok", { kind: "mac" })),
);

/** The problems that block nothing of the voice or Computer Use do not open a notice. */
const KEY_ONLY = reportOf([
  check("screen_recording", "ok", { kind: "system_settings", url: PAGE("ScreenCapture") }),
  check("accessibility", "ok", { kind: "system_settings", url: PAGE("Accessibility") }),
  check("microphone", "ok", { kind: "system_settings", url: PAGE("Microphone") }),
  check("speech_recognition", "ok", { kind: "system_settings", url: PAGE("SpeechRecognition") }),
  check("assistant_key", "problem", { kind: "assistant" }),
  check("helper", "ok", { kind: "mac" }),
  check("shell_link", "ok", { kind: "mac" }),
  check("way_to_talk", "ok", { kind: "voice" }),
]);

/** A problem of the microphone first: the notice reads the first blocking one of the report. */
const MIC_FIRST = reportOf([
  check("screen_recording", "ok", { kind: "system_settings", url: PAGE("ScreenCapture") }),
  check("accessibility", "ok", { kind: "system_settings", url: PAGE("Accessibility") }),
  check("microphone", "problem", { kind: "system_settings", url: PAGE("Microphone") }),
  check("speech_recognition", "ok", { kind: "system_settings", url: PAGE("SpeechRecognition") }),
  check("assistant_key", "problem", { kind: "assistant" }),
  check("helper", "ok", { kind: "mac" }),
  check("shell_link", "ok", { kind: "mac" }),
  check("way_to_talk", "ok", { kind: "voice" }),
]);

function plain(html: string): string {
  return html.replaceAll("&#x27;", "'");
}

function renderPane(lang: "fr" | "en" = "fr"): string {
  return renderToStaticMarkup(createElement(LangProvider, { lang }, createElement(ReadinessPane, null)));
}

function renderPanel(tab: SettingsTab): string {
  const panel: ReactElement = createElement(SettingsPanel, {
    settings: DEFAULT_SETTINGS,
    agents: [],
    tab,
    onTabChange: () => undefined,
    onUpdateSettings: async () => undefined,
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, panel));
}

function workspace(section: string): string {
  return plain(
    renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SimpleWorkspace, {
          lang: "fr",
          settings: { ...DEFAULT_SETTINGS, experienceMode: "simple" },
          slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
          projects: [],
          sessions: [],
          approvals: [],
          missions: [],
          assistantMessages: [],
          schedules: [],
          computerUseSteps: [],
          pendingProposal: null,
          usageReport: null,
          sendingAssistant: false,
          resumingMissions: {},
          section,
          selectedSessionId: null,
          tasksContent: null,
          usageContent: null,
          memoryContent: null,
          projectsContent: null,
          settingsContent: null,
          sessionContent: null,
          onChangeSection: () => undefined,
          onChangeMode: () => undefined,
          onToggleLanguage: () => undefined,
          onSendAssistant: async () => undefined,
          onDecideProposal: async () => undefined,
          onResolveApproval: async () => undefined,
          onOpenSession: () => undefined,
          onBackFromSession: () => undefined,
          onCancelSession: async () => undefined,
          onRetrySession: async () => undefined,
          onStopMission: async () => undefined,
          onResumeMission: async () => undefined,
        }),
      ),
    ),
  );
}

async function mounted(what: (container: HTMLElement, root: Root) => Promise<void>): Promise<void> {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);
  try {
    await what(container, root);
  } finally {
    root.unmount();
    container.remove();
    await sleep(10);
  }
}

const originalGetReadiness = api.getReadiness;
const originalFetch = globalThis.fetch;

interface BridgeMessage {
  action: string;
  check?: string;
}

/**
 * A bridge of the native shell for the duration of a test: the pages of System Settings go
 * through it, and what it receives is recorded here.
 */
async function withBridge(what: (posted: BridgeMessage[]) => Promise<void>): Promise<void> {
  const posted: BridgeMessage[] = [];
  const shell = win as unknown as {
    webkit?: { messageHandlers?: { thinnyNative?: { postMessage: (msg: unknown) => void } } };
  };
  shell.webkit = { messageHandlers: { thinnyNative: { postMessage: (msg) => posted.push(msg as BridgeMessage) } } };
  try {
    await what(posted);
  } finally {
    delete shell.webkit;
  }
}

describe("the page of readiness", () => {
  test("claims nothing before the daemon answered", () => {
    setReadinessReport(null);
    const html = renderPane();
    expect(html).not.toContain('class="dot');
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Tout est pr");
  });

  test("lists the eight checks in the order of the report, each with its state dot", () => {
    setReadinessReport(TWO_PROBLEMS);
    const html = plain(renderPane());
    const names = [
      "Enregistrement de l'écran",
      "Accessibilité",
      "Micro",
      "Reconnaissance vocale",
      "Clé de l'assistant",
      "Outil de contrôle de l'écran",
      "Application du Mac",
      "Raccourci ou mot de réveil",
    ];
    let at = -1;
    for (const name of names) {
      const next = html.indexOf(name);
      expect(next, name).toBeGreaterThan(at);
      at = next;
    }
    expect(html.match(/class="dot dot-completed"/g)).toHaveLength(5);
    expect(html.match(/class="dot dot-error"/g)).toHaveLength(2);
    expect(html.match(/class="dot dot-signal-grey"/g)).toHaveLength(1);
  });

  test("says the sentence of each problem, with one button for it", () => {
    setReadinessReport(TWO_PROBLEMS);
    const html = plain(renderPane());
    expect(html).toContain(readinessSentence("accessibility", "fr"));
    expect(html).toContain(readinessSentence("assistant_key", "fr"));
    expect(html.match(/>Ouvrir Réglages<\/button>/g)).toHaveLength(1);
    expect(html.match(/>Ouvrir<\/button>/g)).toHaveLength(1);
  });

  test("says Tout est prêt when nothing is a problem, and draws no button", () => {
    setReadinessReport(ALL_OK);
    const html = plain(renderPane());
    expect(html).toContain("Tout est prêt.");
    expect(html).not.toContain("<button");
  });

  test("says when the checks were read", () => {
    setReadinessReport(TWO_PROBLEMS);
    const html = plain(renderPane());
    expect(html).toContain("Vérifié");
  });

  test("says its words in English too", () => {
    setReadinessReport(TWO_PROBLEMS);
    const html = renderPane("en");
    expect(html).toContain("Readiness");
    expect(html).toContain(readinessSentence("accessibility", "en"));
  });

  test("opens the page of System Settings through the bridge of the shell", async () => {
    setReadinessReport(TWO_PROBLEMS);
    await withBridge((posted) =>
      mounted(async (container, root) => {
        root.render(createElement(LangProvider, { lang: "fr" }, createElement(ReadinessPane, null)));
        await sleep(20);
        const buttons = Array.from(container.querySelectorAll("button"));
        const open = buttons.find((button) => button.textContent === "Ouvrir Réglages");
        expect(open).toBeDefined();
        open!.click();
        await sleep(10);
        expect(posted).toEqual([{ action: "openSettingsPage", check: "accessibility" }]);
      }),
    );
  });

  test("answers false outside the shell, where no page of System Settings opens", () => {
    expect(openSystemSettingsPage("microphone")).toBe(false);
  });

  test("opens the tab of the console for the fixes that are not a page of System Settings", async () => {
    setReadinessReport(TWO_PROBLEMS);
    const tabs: SettingsTab[] = [];
    await mounted(async (container, root) => {
      root.render(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(ReadinessPane, { onChangeTab: (tab) => tabs.push(tab) }),
        ),
      );
      await sleep(20);
      const buttons = Array.from(container.querySelectorAll("button"));
      const open = buttons.find((button) => button.textContent === "Ouvrir");
      expect(open).toBeDefined();
      open!.click();
      await sleep(10);
      expect(tabs).toEqual(["providers"]);
    });
  });
});

describe("the column and the search", () => {
  test("the page sits right after General, in the group of preferences", () => {
    expect(SETTINGS_TABS[1]).toBe("readiness");
    const preferences = SETTINGS_TABS;
    expect(preferences.indexOf("readiness")).toBeLessThan(preferences.indexOf("appearance"));
  });

  test("the words of the search find it in both languages", () => {
    expect(searchSettings("préparation", "fr")?.map((hit) => hit.tab)).toContain("readiness");
    expect(searchSettings("readiness", "en")?.map((hit) => hit.tab)).toContain("readiness");
    expect(searchSettings("micro", "fr")?.map((hit) => hit.tab)).toContain("readiness");
  });

  test("the button of the page wears the dot of attention while a problem exists", () => {
    setReadinessReport(TWO_PROBLEMS);
    const html = renderPanel("general");
    expect(html).toMatch(/id="settings-tab-readiness"[^>]*><i class="dot dot-error" aria-hidden="true"/);
    setReadinessReport(ALL_OK);
    const clean = renderPanel("general");
    expect(clean).not.toMatch(/id="settings-tab-readiness"[^>]*><i class="dot/);
    setReadinessReport(null);
    expect(renderPanel("general")).not.toMatch(/id="settings-tab-readiness"[^>]*><i class="dot/);
  });
});

describe("the hook useReadiness", () => {
  test("is null before the first answer, then follows the event and reads again every 60 s", async () => {
    setReadinessReport(null);
    let served: ReadinessReport = TWO_PROBLEMS;
    api.getReadiness = async () => served;

    const periods: number[] = [];
    const ticks: Array<() => void> = [];
    const realSetInterval = win.setInterval.bind(win);
    win.setInterval = ((fn: () => void, ms?: number) => {
      periods.push(ms ?? 0);
      ticks.push(fn);
      return realSetInterval(fn, ms);
    }) as typeof win.setInterval;

    const seen: Array<ReadinessReport | null> = [];
    const Probe = (): null => {
      seen.push(useReadiness());
      return null;
    };

    try {
      await mounted(async (_, root) => {
        root.render(createElement(Probe));
        // Null at the first render, then the answer of the mount. The hook is read again until
        // it holds the expected answer, never after a sleep: the test holds on a machine slower
        // than the one that wrote it.
        const until = async (done: () => boolean): Promise<void> => {
          for (let attempt = 0; attempt < 200 && !done(); attempt += 1) {
            await sleep(10);
          }
        };
        await until(() => seen.length > 0 && seen.at(-1) !== null);
        expect(seen[0]).toBeNull();
        expect(seen.at(-1)).toBe(TWO_PROBLEMS);
        // The event keeps the report current without a read.
        setReadinessReport(ALL_OK);
        await until(() => seen.at(-1) === ALL_OK);
        expect(seen.at(-1)).toBe(ALL_OK);
        // The clock of 60 s reads the report again.
        expect(periods).toContain(60000);
        served = TWO_PROBLEMS;
        const tick = ticks.at(-1)!;
        tick();
        await until(() => seen.at(-1) === TWO_PROBLEMS);
        expect(seen.at(-1)).toBe(TWO_PROBLEMS);
      });
    } finally {
      win.setInterval = realSetInterval;
      // The stub must not answer the mounts of the tests after this one.
      api.getReadiness = originalGetReadiness;
    }
  });
});

describe("the notice of the workspaces", () => {
  test("shows the sentence of the first blocking problem and its two buttons", () => {
    setReadinessReport(MIC_FIRST);
    const html = workspace("chat");
    expect(html).toContain("notice notice-warn");
    expect(html).toContain(readinessSentence("microphone", "fr"));
    expect(html).toContain(">Ouvrir Réglages</button>");
    expect(html).toContain(">Voir</button>");
  });

  test("shows nothing while the problems block nothing of the voice or Computer Use", () => {
    setReadinessReport(KEY_ONLY);
    expect(workspace("chat")).not.toContain("notice-warn");
  });

  test("shows nothing before the daemon answered", () => {
    setReadinessReport(null);
    expect(workspace("chat")).not.toContain("notice-warn");
  });

  test("opens the page of the fix, and the page of the settings for Voir", async () => {
    setReadinessReport(MIC_FIRST);
    const tabs: SettingsTab[] = [];
    await withBridge((posted) =>
      mounted(async (container, root) => {
        root.render(
          createElement(
            LangProvider,
            { lang: "fr" },
            createElement(ReadinessNotice, { lang: "fr", onOpenSettingsTab: (tab) => tabs.push(tab) }),
          ),
        );
        await sleep(20);
        const buttons = Array.from(container.querySelectorAll("button"));
        const openSettings = buttons.find((button) => button.textContent === "Ouvrir Réglages");
        const see = buttons.find((button) => button.textContent === "Voir");
        expect(openSettings).toBeDefined();
        expect(see).toBeDefined();
        openSettings!.click();
        see!.click();
        await sleep(10);
        expect(posted).toEqual([{ action: "openSettingsPage", check: "microphone" }]);
        expect(tabs).toEqual(["readiness"]);
      }),
    );
  });
});

describe("the button of the thread", () => {
  test("the action open_settings draws a button that opens the page of its target", async () => {
    const message: AssistantMessage = {
      id: "m1",
      role: "assistant",
      source: "voice",
      language: "fr",
      text: "Je ne peux pas écouter pour l'instant.",
      speechText: null,
      actions: [{ tool: "open_settings", ok: true, summary: "Ouvrir Réglages", target: "microphone" }],
      missionId: null,
      createdAt: "2026-12-24T09:00:00.000Z",
    };
    await withBridge((posted) =>
      mounted(async (container, root) => {
        root.render(
          createElement(
            LangProvider,
            { lang: "fr" },
            createElement(AssistantThread, {
              slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
              settings: DEFAULT_SETTINGS,
              messages: [message],
              missions: [],
              approvals: [],
              sending: false,
              resumingMissions: {},
              onSendMessage: async () => undefined,
              onStopMission: async () => undefined,
              onResumeMission: async () => undefined,
              onResolveApproval: async () => undefined,
              onUpdateSettings: async () => undefined,
              onOpenSettings: () => undefined,
              onSelectSession: () => undefined,
            }),
          ),
        );
        await sleep(20);
        const buttons = Array.from(container.querySelectorAll("button"));
        const open = buttons.find((button) => button.textContent === "Ouvrir Réglages");
        expect(open).toBeDefined();
        open!.click();
        await sleep(10);
        expect(posted).toEqual([{ action: "openSettingsPage", check: "microphone" }]);
      }),
    );
  });
});

describe("the words of the readiness", () => {
  test("read alike through the API route of the daemon", async () => {
    const asked: string[] = [];
    globalThis.fetch = (async (input: unknown) => {
      asked.push(String(input));
      return {
        ok: true,
        status: 200,
        json: async () => ({ report: TWO_PROBLEMS }),
      } as unknown as Response;
    }) as typeof fetch;
    try {
      const report = await api.getReadiness();
      expect(report).toEqual(TWO_PROBLEMS);
      expect(asked[0]).toContain("/api/readiness");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
