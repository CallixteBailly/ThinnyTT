import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS, buildSlimeState } from "@thinnytt/shared";
import { ApprovalsModeSwitch } from "../src/components/ApprovalsModeSwitch";
import { SimpleWorkspace } from "../src/components/SimpleWorkspace";
import { LangProvider } from "../src/i18n";

/**
 * The control of the mode of authorization: two segments under the composer of the Simple, the
 * one of the settings pressed, and a press on the other asking for the change.
 */

// The part that needs a real press mounts on happy-dom, on the pattern of thinny-agent-ui.test.tsx.
const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];
const win = new Window();
globalAny.window = win;
globalAny.document = win.document;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;
globalAny.getComputedStyle = win.getComputedStyle.bind(win);

afterAll(() => {
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

/** The markup of the switch in French, with its quotes as typed. */
const markupOf = (value: "full" | "ask"): string =>
  renderToStaticMarkup(
    createElement(LangProvider, { lang: "fr" }, createElement(ApprovalsModeSwitch, { lang: "fr", value, onChange: () => undefined })),
  ).replaceAll("&#x27;", "'");

/** Whether the segment of a word is the one pressed. */
const pressed = (html: string, word: string): boolean =>
  new RegExp(`<button[^>]*aria-pressed="true"[^>]*>${word}</button>`).test(html);

describe("the control of the mode of authorization", () => {
  test("says its two words, names the group, and presses the one of the settings", () => {
    const full = markupOf("full");
    expect(full).toContain('role="group"');
    expect(full).toContain('aria-label="Mode d\'autorisation"');
    expect(full).toContain(">Tout autoriser</button>");
    expect(full).toContain(">Me demander</button>");
    expect(pressed(full, "Tout autoriser")).toBe(true);
    expect(pressed(full, "Me demander")).toBe(false);
    // The pressed segment wears the class the console draws with; the other wears none.
    expect(full).toMatch(/class="seg-btn is-on"[^>]*aria-pressed="true"[^>]*>Tout autoriser/);

    const ask = markupOf("ask");
    expect(pressed(ask, "Me demander")).toBe(true);
    expect(pressed(ask, "Tout autoriser")).toBe(false);
  });

  test("a press on the other segment asks for the change, a press on the pressed one asks nothing", async () => {
    const chosen: string[] = [];
    const host = win.document.createElement("div");
    win.document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(ApprovalsModeSwitch, { lang: "fr", value: "full", onChange: (mode) => chosen.push(mode) }));
    });
    const buttons = Array.from(host.querySelectorAll("button"));
    expect(buttons.map((button) => button.textContent)).toEqual(["Tout autoriser", "Me demander"]);

    await act(async () => {
      buttons[0]!.click();
    });
    expect(chosen).toEqual([]);

    await act(async () => {
      buttons[1]!.click();
    });
    expect(chosen).toEqual(["ask"]);
    await act(async () => {
      root.unmount();
    });
  });

  test("the Simple draws it under its composer, with the mode of the settings pressed", () => {
    const render = (agentApprovals: "full" | "ask"): string =>
      renderToStaticMarkup(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(SimpleWorkspace, {
            lang: "fr",
            settings: { ...DEFAULT_SETTINGS, experienceMode: "simple", agentApprovals },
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
            section: "chat",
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
            onChangeApprovals: () => undefined,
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
      ).replaceAll("&#x27;", "'");

    // The agents are allowed everything by default: the caption, the group and its pressed word.
    const full = render("full");
    expect(full).toContain("nod-composer-foot");
    expect(full).toContain(">Autorisations</span>");
    expect(full).toContain('aria-label="Mode d\'autorisation"');
    expect(pressed(full, "Tout autoriser")).toBe(true);
    expect(pressed(full, "Me demander")).toBe(false);
    // The control stands under the field of the order, inside the dock of the composer.
    expect(full.indexOf("nod-composer-foot")).toBeGreaterThan(full.indexOf('class="nod-composer"'));
    // The welcome says what the mode does: nothing is asked under "full".
    expect(full).toContain("j'agis sans te demander.");
    expect(full).not.toContain("je demande toujours avant une action sensible");

    const ask = render("ask");
    expect(pressed(ask, "Me demander")).toBe(true);
    expect(pressed(ask, "Tout autoriser")).toBe(false);
    expect(ask).toContain("je demande toujours avant une action sensible");
    expect(ask).not.toContain("j'agis sans te demander.");
  });
});
