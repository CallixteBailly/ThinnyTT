import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  EXPERT_MODE_AVAILABLE,
  buildSlimeState,
  nextExperienceMode,
  resolveExperienceMode,
} from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { SimpleWorkspace } from "../src/components/SimpleWorkspace";

const workspaceHtml = (extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(SimpleWorkspace, {
        lang: "fr",
        // The owner had chosen the Expert before it was closed.
        settings: { ...DEFAULT_SETTINGS, experienceMode: "expert" },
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
        onSendAssistant: async () => undefined,
        onDecideProposal: async () => undefined,
        onResolveApproval: async () => undefined,
        onOpenSession: () => undefined,
        onBackFromSession: () => undefined,
        onCancelSession: async () => undefined,
        onRetrySession: async () => undefined,
        onStopMission: async () => undefined,
        onResumeMission: async () => undefined,
        ...extra,
      }),
    ),
  );

describe("The Expert console is closed", () => {
  test("the flag says so", () => {
    expect(EXPERT_MODE_AVAILABLE).toBe(false);
  });

  test("a stored Expert opens the Simple while it is closed, and the Expert again once it opens", () => {
    expect(resolveExperienceMode("expert", false)).toBe("simple");
    expect(resolveExperienceMode("expert", true)).toBe("expert");
    expect(resolveExperienceMode("simple", true)).toBe("simple");
    expect(resolveExperienceMode(undefined, true)).toBe("simple");
    expect(resolveExperienceMode("expert")).toBe("simple");
  });

  test("the shortcut has no other experience to go to while it is closed", () => {
    expect(nextExperienceMode("simple", false)).toBeNull();
    expect(nextExperienceMode("simple", true)).toBe("expert");
    expect(nextExperienceMode("expert", true)).toBe("simple");
    expect(nextExperienceMode("simple")).toBeNull();
  });

  test("the Simple draws no switch while it is closed, and its switch again once it opens", () => {
    const closed = workspaceHtml();
    expect(closed).toContain("nod-shell");
    expect(closed).not.toContain("nod-mode-switch");
    expect(closed).not.toContain(">Simple</button><button");

    const open = workspaceHtml({ expertModeAvailable: true });
    expect(open).toContain("nod-mode-switch");
    expect(open).toContain(">Simple</button><button");
  });

  test("the app resolves its mode through the rule, and its shortcut through the next mode", () => {
    const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    // No reading of the stored mode beside the rule: a raw test left somewhere would let the Expert by.
    expect(source).not.toMatch(/(settingsRef\.current|settings)\.experienceMode\s*(\?\?|===|!==)/);
    expect(source.match(/resolveExperienceMode\(/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(source).toContain("nextExperienceMode(");
    expect(source).not.toContain('experienceMode ?? "simple"');
  });
});
