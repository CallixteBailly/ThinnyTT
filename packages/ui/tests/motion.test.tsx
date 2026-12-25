import { describe, expect, test } from "bun:test";
import { createElement, useRef, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import {
  DEFAULT_SETTINGS,
  buildSlimeState,
  type SessionRecord,
  type UsageDailyPoint,
  type UsageReport,
} from "@thinnytt/shared";
import type { UiSession } from "../src/api";
import { EASE_ARRIVE, MOTION, easeOutExpo, interpolate, tweenValue, useTweenedNumber } from "../src/motion";
import { awaitingPage, useBoardMotion, useDotPulse } from "../src/elementMotion";
import { SimpleBoard } from "../src/components/SimpleBoard";
import { SimpleWorkspace } from "../src/components/SimpleWorkspace";
import { TaskStack } from "../src/components/TaskStack";
import { UsagePanel } from "../src/components/UsagePanel";
import { LangProvider } from "../src/i18n";

/**
 * The Motion Rule, by what a machine can check: the durations, the curve, what a server render
 * shows, the names the script reads in the board, and the styles of what moves.
 */

const consoleSheet = readFileSync(new URL("../src/console.css", import.meta.url), "utf8");
const elementMotionSource = readFileSync(new URL("../src/elementMotion.ts", import.meta.url), "utf8");
const usagePanelSource = readFileSync(new URL("../src/components/UsagePanel.tsx", import.meta.url), "utf8");
const proposalCardSource = readFileSync(new URL("../src/components/ProposalCard.tsx", import.meta.url), "utf8");
const simpleWorkspaceSource = readFileSync(new URL("../src/components/SimpleWorkspace.tsx", import.meta.url), "utf8");
const taskStackSource = readFileSync(new URL("../src/components/TaskStack.tsx", import.meta.url), "utf8");
const token = (name: string): string | undefined =>
  consoleSheet.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim();

describe("the durations of the motion", () => {
  test("stay at or under 200 ms, in the script and in the tokens", () => {
    for (const duration of Object.values(MOTION)) expect(duration).toBeLessThanOrEqual(200);
    expect(MOTION.fast).toBeLessThan(MOTION.base);
    expect(MOTION.base).toBeLessThan(MOTION.slow);
    expect(token("--motion-fast")).toBe(`${MOTION.fast}ms`);
    expect(token("--motion")).toBe(`${MOTION.base}ms`);
    expect(token("--motion-slow")).toBe(`${MOTION.slow}ms`);
  });

  test("give the script and the styles one curve of arrival", () => {
    expect(token("--ease-arrive")).toBe(EASE_ARRIVE);
  });
});

describe("the curve of arrival", () => {
  test("starts at 0, ends at 1, and never runs past it", () => {
    expect(easeOutExpo(0)).toBe(0);
    expect(easeOutExpo(1)).toBe(1);
    expect(easeOutExpo(2)).toBe(1);
    for (let step = 1; step <= 100; step += 1) {
      const value = easeOutExpo(step / 100);
      expect(value).toBeLessThanOrEqual(1);
      expect(value).toBeGreaterThanOrEqual(easeOutExpo((step - 1) / 100));
    }
  });

  test("covers half the distance in the first tenth of the time", () => {
    expect(easeOutExpo(0.1)).toBeGreaterThan(0.49);
    expect(easeOutExpo(0.1)).toBeLessThan(0.51);
  });

  test("carries a value to its target and never past it", () => {
    expect(interpolate(-1, 0, 10)).toBe(0);
    expect(interpolate(2, 0, 10)).toBe(10);
    expect(interpolate(0.5, 100, 200)).toBeGreaterThan(190);
    expect(interpolate(0.5, 100, 50)).toBeLessThan(55);
  });
});

function Figure({ value }: { value: number | null }) {
  return createElement("b", null, useTweenedNumber(value));
}

describe("a number that rolls", () => {
  test("settles at once where there is no window", () => {
    const seen: number[] = [];
    tweenValue({ from: 0, to: 5, duration: MOTION.base, onUpdate: (value) => seen.push(value) })();
    expect(seen).toEqual([5]);
  });

  test("shows its target in a server render, and null stays empty", () => {
    expect(renderToStaticMarkup(createElement(Figure, { value: 12.5 }))).toBe("<b>12.5</b>");
    expect(renderToStaticMarkup(createElement(Figure, { value: null }))).toBe("<b></b>");
  });
});

const AT = "2026-12-19T09:40:00.000Z";

const session = (id: string, status: SessionRecord["status"]): SessionRecord =>
  ({
    id,
    projectId: null,
    projectName: "ThinnyTT",
    agentType: "zcode",
    nativeSessionId: null,
    cwd: "/tmp",
    worktreePath: null,
    title: `Session ${id}`,
    status,
    origin: "managed",
    lastSummary: "Erreur : limite d'usage atteinte pour ce tour",
    missionId: null,
    diagnosis: null,
    closedAt: null,
    archivedAt: null,
    createdAt: AT,
    updatedAt: AT,
    lastActivityAt: AT,
  }) as SessionRecord;

const render = (element: ReactElement): string =>
  renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, element)).replaceAll("&#x27;", "'");

describe("the Simple board", () => {
  test("names each row by its session, in the order of its groups, and each block that only shifts", () => {
    const html = render(
      createElement(SimpleBoard, {
        sessions: [session("a", "running"), session("b", "waiting_approval"), session("c", "error"), session("d", "completed")],
        approvals: [],
        lang: "fr",
        retryingSessions: {},
        onSelectSession: () => {},
        onRetrySession: () => {},
        onArchiveSession: () => {},
      }),
    );
    // What waits for him, what failed, what runs, then the fold of the finished ones.
    expect(html.match(/data-sid="[^"]+"/g)).toEqual(['data-sid="b"', 'data-sid="c"', 'data-sid="a"', 'data-sid="d"']);
    for (const block of ["head:waiting", "head:failed", "head:running", "fold"]) {
      expect(html).toContain(`data-move="${block}"`);
    }
    expect(html.match(/data-move="[^"]+"/g)?.length).toBe(4);
  });
});

function Hooked() {
  const scope = useRef<HTMLDivElement>(null);
  useBoardMotion(scope, []);
  useDotPulse(scope);
  return createElement("div", { ref: scope });
}

describe("the hooks of the elements", () => {
  test("render on the server without a window, and add nothing to the page", () => {
    expect(renderToStaticMarkup(createElement(Hooked))).toBe("<div></div>");
  });

  test("the dots are read after every render, so a container opened late knows its rows before they change", () => {
    // No source to give: a view opened, a popover unfolded, a session changed, all are read the same.
    expect(elementMotionSource).toMatch(/export function useDotPulse\(scope: RefObject<HTMLElement \| null>\): void/);
    expect(elementMotionSource).not.toMatch(/useDotPulse\([^)]*,/);
    const hook = elementMotionSource.slice(elementMotionSource.indexOf("export function useDotPulse"));
    expect(hook.slice(hook.indexOf("useLayoutEffect(() => {"))).toMatch(/\n  \}\);\n\}/);
  });
});

const uiSession = (id: string, status: UiSession["status"]): UiSession =>
  ({
    id,
    nativeSessionId: null,
    projectId: null,
    agentType: "zcode",
    title: `Session ${id}`,
    cwd: "/tmp",
    status,
    origin: "managed",
    useWorktree: false,
    worktreePath: null,
    lastSummary: null,
    recapAt: null,
    pinnedSkills: [],
    createdAt: AT,
    updatedAt: AT,
    closedAt: null,
    archivedAt: null,
  }) as UiSession;

describe("the Simple workspace", () => {
  test("in the view of the tasks, each card of an open session carries the name of its session, and its dot", () => {
    const a = uiSession("a", "running");
    const b = uiSession("b", "waiting_approval");
    const html = render(
      createElement(SimpleWorkspace, {
        lang: "fr",
        settings: { ...DEFAULT_SETTINGS, experienceMode: "simple" },
        slimeState: buildSlimeState({ voiceState: "idle", sessions: [a, b], approvals: [] }),
        projects: [],
        sessions: [a, b],
        approvals: [],
        missions: [],
        assistantMessages: [],
        schedules: [],
        computerUseSteps: [],
        pendingProposal: null,
        usageReport: null,
        sendingAssistant: false,
        resumingMissions: {},
        section: "tasks",
        selectedSessionId: null,
        tasksContent: null,
        usageContent: null,
        memoryContent: null,
        projectsContent: null,
        settingsContent: null,
        sessionContent: null,
        onChangeSection: () => {},
        onChangeMode: () => {},
        onToggleLanguage: () => {},
        onSendAssistant: async () => {},
        onDecideProposal: async () => {},
        onResolveApproval: async () => {},
        onOpenSession: () => {},
        onBackFromSession: () => {},
        onCancelSession: async () => {},
        onRetrySession: async () => {},
        onStopMission: async () => {},
        onResumeMission: async () => {},
      }),
    );
    expect(html.match(/<li class="nod-item-card" data-session-id="[^"]+"/g)).toEqual([
      '<li class="nod-item-card" data-session-id="a"',
      '<li class="nod-item-card" data-session-id="b"',
    ]);
    expect(html).toMatch(/data-session-id="a"[\s\S]*?<i class="dot dot-running"/);
    expect(html).toMatch(/data-session-id="b"[\s\S]*?<i class="dot dot-waiting"/);
    // The list is watched: the dot of a card announces its change of state.
    expect(simpleWorkspaceSource).toContain("useDotPulse(openListRef)");
    expect(simpleWorkspaceSource).toMatch(/<ul className="nod-card-list" ref=\{openListRef\}>/);
  });

  test("the bar of the tasks docked above the composer carries a name, and names each row of its popover", () => {
    const html = render(
      createElement(TaskStack, {
        lang: "fr",
        sessions: [uiSession("a", "running")],
        approvals: [],
        missions: [],
        onOpenSession: () => {},
        onCancelSession: () => {},
        onStopMission: () => {},
        onViewAllTasks: () => {},
      }),
    );
    expect(html).toMatch(/<button type="button" class="nod-task-bar" data-sid="stack" aria-expanded="false">/);
    expect(html).toMatch(/data-sid="stack"[^>]*>\s*<i class="dot dot-running"/);
    // The bar and the rows are watched: a dot announces its change of state.
    expect(taskStackSource).toContain("useDotPulse(rootRef)");
    expect(taskStackSource.match(/data-session-id=\{session\.id\}/g)?.length).toBe(2);
    expect(taskStackSource).toContain("data-sid={`mission:${mission.id}`}");
    // In the thread, the card of a mission is watched the same way.
    expect(simpleWorkspaceSource).toContain("useDotPulse(threadRef)");
    expect(simpleWorkspaceSource).toMatch(/className="nod-action-card" data-sid=\{`mission:\$\{mission\.id\}`\}/);
  });
});

describe("the choice that glides", () => {
  test("waits for a page that follows its click after a round trip, never longer than a movement", () => {
    expect(awaitingPage(false, 0)).toBe(true);
    expect(awaitingPage(false, 22)).toBe(true);
    expect(awaitingPage(false, MOTION.slow)).toBe(false);
    expect(awaitingPage(true, 0)).toBe(false);
    expect(awaitingPage(true, MOTION.slow)).toBe(false);
  });

  test("asks again at the next frame while it waits, and a click that came since ends the wait", () => {
    expect(elementMotionSource).toMatch(/awaitingPage\(followed, view\.performance\.now\(\) - start\.at\)/);
    expect(elementMotionSource).toMatch(/requestAnimationFrame\(\(\) => settle\(start\)\)/);
    expect(elementMotionSource).toMatch(/if \(lifted !== start\) return/);
  });
});

const chartReport = (spent: number[]): UsageReport => {
  let total = 0;
  const dailySeries: UsageDailyPoint[] = spent.map((spentUsd, index) => {
    total += spentUsd;
    return {
      day: `2026-12-${String(index + 1).padStart(2, "0")}`,
      spentUsd,
      cumulativeUsd: Math.round(total * 100) / 100,
      turns: spentUsd > 0 ? 1 : 0,
    };
  });
  return {
    month: "2026-12",
    monthlyBudgetUsd: 12,
    taskCheckInUsd: null,
    spentUsd: Math.round(total * 100) / 100,
    projectedMonthUsd: Math.round(total * 100) / 100,
    remainingUsd: 12 - Math.round(total * 100) / 100,
    budgetReached: false,
    todayUsd: 0,
    totalTurns: 1,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    daysElapsed: spent.length,
    daysInMonth: 31,
    dailySeries,
    entries: [],
  };
};

describe("the chart of the usage", () => {
  test("wears no chosen day before a choice, and a marker only on the days that spent", () => {
    const html = render(
      createElement(UsagePanel, {
        lang: "fr",
        report: chartReport([0.4, 0, 0.2, 0]),
        loading: false,
        month: "2026-12",
      }),
    );
    expect(html).not.toContain("is-sel");
    expect(html).not.toContain("nod-chart-cursor");
    expect(html.match(/class="nod-chart-point"/g)?.length).toBe(2);
    expect(html.match(/class="nod-chart-hit"/g)?.length).toBe(4);
  });

  test("shows its figures whole in a server render", () => {
    const html = render(
      createElement(UsagePanel, { lang: "fr", report: chartReport([0.4, 0.6]), loading: false, month: "2026-12" }),
    );
    expect(html).toContain("$1,00");
  });

  test("keeps one element from the first chosen day to the next, so that the first move travels too", () => {
    expect(usagePanelSource).toMatch(/key="chosen"/);
    expect(usagePanelSource).not.toMatch(/chosen-\$\{/);
    expect(usagePanelSource).not.toContain("hadSelection");
  });

  test("chooses its day by a click alone: the pointer passing over a day moves nothing", () => {
    expect(usagePanelSource).not.toContain("onMouseEnter");
    expect(usagePanelSource).toMatch(/className="nod-chart-hit"\s*onClick=\{\(\) => setSelectedDay\(p\.pt\)\}/);
  });
});

describe("the styles of the motion", () => {
  test("the copies take no pointer, and the row that travels is hidden until its copy lands", () => {
    expect(consoleSheet).toMatch(/\.slide-ghost\s*\{[^}]*pointer-events:\s*none/);
    expect(consoleSheet).toMatch(/\.row-ghost\s*\{[^}]*pointer-events:\s*none/);
    expect(consoleSheet).toMatch(/\.srow\.is-travelling,\s*\n\.fold-row\.is-travelling\s*\{\s*visibility:\s*hidden/);
  });

  test("an active choice shows no colour of its own while the copy travels", () => {
    for (const group of ["seg", "settings-tabs", "ptabs"]) {
      expect(consoleSheet).toContain(`.${group}.is-sliding > .is-on`);
    }
  });

  test("the switch of the workspace changes the page at once and never glides", () => {
    expect(consoleSheet).not.toMatch(/\.nod-mode-switch\.is-sliding/);
    expect(elementMotionSource).not.toMatch(/SLIDE_GROUPS = "[^"]*nod-mode-switch/);
  });

  test("the dot swells to a quarter more, then comes back, with a ring of its colour", () => {
    expect(elementMotionSource).toMatch(/transform: "scale\(1\.25\)", offset: 0\.35/);
    expect(elementMotionSource).toMatch(/boxShadow: ring\(7, 0\), transform: "scale\(1\)"/);
    expect(elementMotionSource).toMatch(/"scale\(1\)", easing: EASE_ARRIVE/);
  });

  test("an approval and every card of action of the Simple thread arrive by their transition, from a style they start with", () => {
    expect(consoleSheet).toMatch(
      /\.approval,\s*\.nod-action-card\s*\{[^}]*transition:\s*opacity var\(--motion\) var\(--ease-arrive\), transform var\(--motion\) var\(--ease-arrive\)/,
    );
    expect(consoleSheet).toMatch(/@starting-style\s*\{\s*\.approval,\s*\.nod-action-card\s*\{[^}]*opacity:\s*0;\s*transform:\s*translateY\(-4px\)/);
    // The approval, the proposal and the mission to decide share that class, in the thread of the Simple.
    expect(proposalCardSource.match(/className="nod-action-card"/g)?.length).toBe(2);
    expect(simpleWorkspaceSource).toContain('className="nod-action-card"');
  });

  test("the marker of the chosen day moves by a transform alone", () => {
    expect(consoleSheet).toMatch(/\.nod-chart-cursor\s*\{[^}]*transition:\s*transform/);
  });

  test("the target of a day answers the pointer by its fill alone, and the press a step more", () => {
    expect(consoleSheet).toMatch(/\.nod-chart-hit:hover\s*\{\s*fill-opacity:\s*0\.16;?\s*\}/);
    expect(consoleSheet).toMatch(/\.nod-chart-hit:active\s*\{\s*fill-opacity:\s*0\.3/);
  });
});
