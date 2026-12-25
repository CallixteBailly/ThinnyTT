import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  buildSlimeState,
  type ApprovalRequest,
  type AssistantMessage,
  type AssistantMission,
  type PendingProposal,
  type ScheduleRecord,
  type SessionRecord,
  type SessionStatus,
} from "@thinnytt/shared";
import { LangProvider, tr, type UiLang } from "../src/i18n";
import type { PushState } from "../src/push-client";
import type { UiSession } from "../src/api";
import { describeNextRun } from "../src/scheduleLabels";
import type { PhoneAssistantProps } from "../src/components/phone/PhoneAssistant";
import { PhoneAssistant } from "../src/components/phone/PhoneAssistant";
import { PhoneSessions } from "../src/components/phone/PhoneSessions";
import { PhoneSettings } from "../src/components/phone/PhoneSettings";
import { PhoneTasks } from "../src/components/phone/PhoneTasks";
import { SessionPage } from "../src/components/SessionPage";

// The three panels of the phone console and the page of its settings: what each draws from given
// records (states, counts, order, a long title cut, the elapsed time), the two controls of an
// approval that answer at once, a tap that opens, and the composer of the assistant that sends
// where its handler says. Mounted on a real DOM: rows are opened with a tap, the composer with
// the Enter key.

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

const NOW = Date.parse("2026-12-18T11:00:00.000Z");
const OPENED = "2026-12-18T10:00:00.000Z";

const session = (id: string, status: SessionStatus, extra: Partial<SessionRecord> = {}): UiSession =>
  ({
    id,
    projectId: "p",
    projectName: "Delta",
    agentType: "zcode",
    nativeSessionId: `native-${id}`,
    cwd: "/tmp/delta",
    worktreePath: null,
    title: `Title ${id}`,
    status,
    origin: "discovered",
    lastSummary: "",
    closedAt: null,
    archivedAt: null,
    missionId: null,
    createdAt: OPENED,
    updatedAt: OPENED,
    lastActivityAt: OPENED,
    statusSince: OPENED,
    ...extra,
  }) as UiSession;

const approval = (id: string, sessionId: string, extra: Partial<ApprovalRequest> = {}): ApprovalRequest =>
  ({
    id,
    sessionId,
    agentType: "zcode",
    toolName: "write_file",
    description: "Write the report",
    payloadJson: "{}",
    status: "pending",
    createdAt: OPENED,
    resolvedAt: null,
    ...extra,
  }) as ApprovalRequest;

const schedule = (id: string, extra: Partial<ScheduleRecord> = {}): ScheduleRecord =>
  ({
    id,
    title: `Task ${id}`,
    prompt: "Sweep the folder",
    agentType: "thinny",
    projectId: null,
    cwd: "/tmp/delta",
    timing: { kind: "daily", time: "09:00" },
    target: "reuse",
    goal: null,
    enabled: true,
    sessionId: null,
    lastSessionId: null,
    lastRunAt: null,
    nextRunAt: null,
    runCount: 0,
    createdAt: OPENED,
    updatedAt: OPENED,
    ...extra,
  }) as ScheduleRecord;

const mission = (id: string, status: AssistantMission["status"]): AssistantMission =>
  ({
    id,
    goal: `Mission ${id}`,
    language: "fr",
    status,
    steps: [],
    summary: "",
    createdAt: OPENED,
    updatedAt: OPENED,
  }) as AssistantMission;

const message = (id: string, role: AssistantMessage["role"], text: string): AssistantMessage =>
  ({
    id,
    role,
    source: "text",
    language: "fr",
    text,
    speechText: null,
    actions: [],
    missionId: null,
    createdAt: OPENED,
  }) as AssistantMessage;

const noop = () => undefined;
const asyncNoop = async () => undefined;

async function withPanel(
  node: ReactElement,
  fn: (container: HTMLElement, root: Root) => Promise<void> | void,
): Promise<void> {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container);
  root.render(createElement(LangProvider, { lang: "fr" }, node));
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

/** Waits until the selector is in the panel, for the state that travels through the fetch stub. */
async function waitForIn(container: HTMLElement, selector: string, timeoutMs = 1500): Promise<Element | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = container.querySelector(selector);
    if (found) return found;
    if (Date.now() > deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Waits until the panel shows the text, for the sentence an async read or call decides. */
async function waitForText(container: HTMLElement, text: string, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!container.textContent?.includes(text) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Types into a controlled field the way React reads it here: the field takes the focus (the
 * change of its value is watched from the focus on), the value is set under it, and the release
 * of a key carries the new value to the field. The Enter key that follows then reads it.
 */
function type(field: HTMLElement, text: string): void {
  field.focus();
  const setter = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(field, text);
  field.dispatchEvent(new win.KeyboardEvent("keyup", { key: text.slice(-1) || "x", bubbles: true }));
}

const groupHeads = (container: HTMLElement): string[] =>
  [...container.querySelectorAll(".phone-group-head")].map((head) => head.textContent ?? "");

const rowTitles = (container: HTMLElement): string[] =>
  [...container.querySelectorAll(".phone-row-title")].map((title) => title.textContent ?? "");

describe("the sessions panel of the phone", () => {
  test("draws the four states in their order, with their counts, and leaves the archive out", async () => {
    const sessions = [
      session("done-2", "completed"),
      session("run", "running"),
      session("gone", "idle", { archivedAt: OPENED }),
      session("err", "error"),
      session("done-1", "completed", { lastActivityAt: "2026-12-18T10:30:00.000Z", statusSince: "2026-12-18T10:30:00.000Z" }),
      session("wait", "waiting_approval"),
    ];
    await withPanel(
      createElement(PhoneSessions, {
        sessions,
        approvals: [],
        nowMs: NOW,
        onOpenSession: noop,
        onResolveApproval: async () => undefined,
      }),
      (container) => {
        // One group per state, in the order the console reads the states.
        expect(groupHeads(container)).toEqual([
          "En cours1",
          "En attente d'accord1",
          "À reprendre1",
          "Terminées2",
        ]);
        // Within a group the latest first; the archived one is away.
        expect(rowTitles(container)).toEqual([
          "Title run",
          "Title wait",
          "Title err",
          "Title done-1",
          "Title done-2",
        ]);
      },
    );
  });

  test("a row says the agent and how long the state has lasted", async () => {
    await withPanel(
      createElement(PhoneSessions, {
        sessions: [session("run", "running", { statusSince: "2026-12-18T10:00:00.000Z" })],
        approvals: [],
        nowMs: NOW,
        onOpenSession: noop,
        onResolveApproval: async () => undefined,
      }),
      (container) => {
        const row = container.querySelector(".phone-row");
        expect(row).not.toBeNull();
        // The mark of the state, the agent of the session, and one hour in its state.
        expect(row!.querySelector(".dot-running")).not.toBeNull();
        expect(row!.querySelector(".phone-row-meta")!.textContent).toContain("ZCode");
        expect(row!.querySelector(".phone-row-meta")!.textContent).toContain("1 h");
        // A row of the list is at least a thumb tall: the shell holds the height.
        expect(row!.querySelector(".phone-row-main")).not.toBeNull();
      },
    );
  });

  test("a long title is drawn whole in the row and cut by the sheet after two lines", async () => {
    const long = "Refonte du tableau de bord avec les fiches et le filtre des projets ouverts";
    await withPanel(
      createElement(PhoneSessions, {
        sessions: [session("long", "running", { title: long })],
        approvals: [],
        nowMs: NOW,
        onOpenSession: noop,
        onResolveApproval: async () => undefined,
      }),
      (container) => {
        const title = container.querySelector(".phone-row-title");
        expect(title!.textContent).toBe(long);
        // The sheet does the cutting: the rule of the title clamps at two lines.
        const css = readFileSync(new URL("../src/phone.css", import.meta.url), "utf8");
        expect(css).toMatch(/\.phone-row-title\s*\{[^}]*-webkit-line-clamp:\s*2/);
      },
    );
  });

  test("the sheet keeps a bubble and its tool-call rows inside the width of the page", async () => {
    // A bubble of the Mac is 72ch wide, wider than a phone: the sheet caps it to the panel, so
    // the summary of a tool call shrinks with its ellipsis and the state word keeps the gutter
    // (the layout itself is proven on the rehearsal, in after-assistant.png).
    const css = readFileSync(new URL("../src/phone.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.phone-shell \.thread \.bubble\s*\{[^}]*max-width:\s*100%/);
    expect(css).toMatch(/\.phone-shell \.action-row\s*\{[^}]*flex-wrap:\s*wrap/);
  });

  test("the sheet pins the two structural fixes of the readings", async () => {
    // The bounded thread scroller (C-1 of the accessibility reading): the thread box is a flex
    // column, so the panel inside it shrinks and scrolls while the composer stays at the foot.
    // The docked composer (point 3 of the design reading): a page hosting a session page gets a
    // height, so the transcript scrolls inside the page. happy-dom reads no layout, so the sheet
    // itself is pinned: deleting either rule turns this test red.
    const css = readFileSync(new URL("../src/phone.css", import.meta.url), "utf8");
    expect(css).toMatch(
      /\.phone-shell \.phone-assistant-thread\s*\{[^}]*display:\s*flex;\s*flex-direction:\s*column/,
    );
    expect(css).toMatch(/\.phone-shell \.phone-page:has\(> \.session-page\)\s*\{[^}]*height:\s*100%/);
  });

  test("a group holds eight rows and See all unfolds the rest, then folds them back", async () => {
    const done = Array.from({ length: 10 }, (_, index) => session(`d${index}`, "completed"));
    await withPanel(
      createElement(PhoneSessions, {
        sessions: done,
        approvals: [],
        nowMs: NOW,
        onOpenSession: noop,
        onResolveApproval: async () => undefined,
      }),
      async (container) => {
        expect(container.querySelectorAll(".phone-row").length).toBe(8);
        const seeAll = container.querySelector(".phone-see-all");
        expect(seeAll!.textContent).toBe(tr("fr", "phoneSeeAll"));
        await tap(container, ".phone-see-all");
        expect(container.querySelectorAll(".phone-row").length).toBe(10);
        // The control folds back with the word the console already uses.
        expect(container.querySelector(".phone-see-all")!.textContent).toBe(tr("fr", "sessionsFewer"));
        await tap(container, ".phone-see-all");
        expect(container.querySelectorAll(".phone-row").length).toBe(8);
      },
    );
  });

  test("a row waiting for the owner shows Allow and Deny, and they answer at once", async () => {
    const decisions: Array<[string, string]> = [];
    await withPanel(
      createElement(PhoneSessions, {
        sessions: [session("wait", "waiting_approval")],
        approvals: [approval("a1", "wait"), approval("a2", "wait"), approval("other", "elsewhere")],
        nowMs: NOW,
        onOpenSession: noop,
        onResolveApproval: async (id, decision) => {
          decisions.push([id, decision]);
        },
      }),
      async (container) => {
        const row = container.querySelector(".phone-row")!;
        // Two controls per approval, the pair the cards of the console draw: Refuser, then
        // Autoriser in the fill that goes.
        const buttons = [...row.querySelectorAll(".phone-approval-btns button")];
        expect(buttons.map((button) => button.textContent)).toEqual([
          tr("fr", "deny"),
          tr("fr", "allow"),
          tr("fr", "deny"),
          tr("fr", "allow"),
        ]);
        // The two controls are bound to their approval: the group names the tool and the session
        // they decide for, and each button points at the description of its own call.
        const groups = [...row.querySelectorAll(".phone-approval-btns")];
        expect(groups.map((group) => group.getAttribute("role"))).toEqual(["group", "group"]);
        expect(groups[0]!.getAttribute("aria-label")).toBe("write_file · Title wait");
        expect(groups[1]!.getAttribute("aria-label")).toBe("write_file · Title wait");
        const descriptions = [...row.querySelectorAll(".phone-approval-desc")];
        expect(descriptions.map((item) => item.id)).toEqual(["phone-approval-a1", "phone-approval-a2"]);
        groups.forEach((group, index) => {
          const describedBy = [...group.querySelectorAll("button")].map((button) =>
            button.getAttribute("aria-describedby"),
          );
          expect(describedBy).toEqual([descriptions[index]!.id, descriptions[index]!.id]);
        });
        // Nothing asks twice: the first tap decides.
        click(container, ".phone-row-actions button");
        expect(decisions).toEqual([["a1", "deny"]]);
      },
    );
  });

  test("a tap on a row opens the session, and an empty console says so", async () => {
    const opened: string[] = [];
    await withPanel(
      createElement(PhoneSessions, {
        sessions: [session("run", "running"), session("done", "completed")],
        approvals: [],
        nowMs: NOW,
        onOpenSession: (id) => opened.push(id),
        onResolveApproval: async () => undefined,
      }),
      async (container) => {
        await tap(container, ".phone-row-main");
        expect(opened).toEqual(["run"]);
      },
    );
    await withPanel(
      createElement(PhoneSessions, {
        sessions: [],
        approvals: [],
        nowMs: NOW,
        onOpenSession: noop,
        onResolveApproval: async () => undefined,
      }),
      (container) => {
        expect(container.textContent).toContain(tr("fr", "noOpenSessions"));
      },
    );
  });
});

describe("the tasks panel of the phone", () => {
  test("draws the scheduled tasks with their next run and the state of their last run", async () => {
    const tasks = [
      schedule("t1", {
        lastSessionId: "wait",
        lastRunAt: "2026-12-18T10:00:00.000Z",
        runCount: 3,
        nextRunAt: "2026-12-18T11:30:00.000Z",
      }),
      schedule("t2", { enabled: false }),
    ];
    const sessions = [session("wait", "waiting_approval")];
    await withPanel(
      createElement(PhoneTasks, {
        schedules: tasks,
        sessions,
        missions: [],
        nowMs: NOW,
        onOpenTasks: noop,
      }),
      (container) => {
        const rows = [...container.querySelectorAll(".phone-row")];
        expect(rows.length).toBe(2);
        const first = rows[0]!;
        expect(first.querySelector(".phone-row-title")!.textContent).toBe("Task t1");
        // The next run, worded by the helper the Mac sheet uses, at the same instant.
        expect(first.textContent).toContain(describeNextRun(tasks[0]!, "fr", NOW));
        // The state of the last run: the dot and the word of the session it ran in.
        expect(first.querySelector(".dot-waiting")).not.toBeNull();
        expect(first.textContent).toContain(tr("fr", "waiting_approval"));
        // The last run of the other task is known by its date alone, and a paused task says it.
        const second = rows[1]!;
        expect(second.textContent).toContain(tr("fr", "schedulePaused"));
      },
    );
  });

  test("draws the missions with their state, and a tap opens the tasks page", async () => {
    let opened = 0;
    await withPanel(
      createElement(PhoneTasks, {
        schedules: [schedule("t1")],
        sessions: [],
        missions: [mission("m1", "waiting_human"), mission("m2", "running")],
        nowMs: NOW,
        onOpenTasks: () => {
          opened += 1;
        },
      }),
      async (container) => {
        const missionRows = [...container.querySelectorAll("[data-mission]")];
        expect(missionRows.map((row) => row.querySelector(".phone-row-title")!.textContent)).toEqual([
          "Mission m1",
          "Mission m2",
        ]);
        expect(missionRows[0]!.querySelector(".dot-waiting")).not.toBeNull();
        expect(missionRows[0]!.textContent).toContain(tr("fr", "waiting_human"));
        expect(missionRows[1]!.querySelector(".dot-running")).not.toBeNull();
        await tap(container, ".phone-row-main");
        expect(opened).toBe(1);
      },
    );
  });

  test("says when nothing is planned and nothing runs", async () => {
    await withPanel(
      createElement(PhoneTasks, {
        schedules: [],
        sessions: [],
        missions: [],
        nowMs: NOW,
        onOpenTasks: noop,
      }),
      (container) => {
        expect(container.textContent).toContain(tr("fr", "schedulesEmpty"));
        expect(container.textContent).toContain(tr("fr", "phoneNoMissions"));
      },
    );
  });
});

describe("the assistant panel of the phone", () => {
  const base: PhoneAssistantProps = {
    settings: DEFAULT_SETTINGS,
    slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
    messages: [message("u1", "user", "Lance les tests"), message("a1", "assistant", "Fait.")],
    missions: [],
    approvals: [],
    sending: false,
    resumingMissions: {},
    pendingProposal: null,
    onSend: asyncNoop,
    onDecideProposal: asyncNoop,
    onResolveApproval: asyncNoop,
    onStopMission: asyncNoop,
    onResumeMission: asyncNoop,
    onUpdateSettings: asyncNoop,
    onOpenSession: noop,
  };

  test("draws the thread with its messages, and the composer under it", async () => {
    await withPanel(createElement(PhoneAssistant, base), (container) => {
      // The thread of the assistant, and the order field of the session page.
      expect(container.querySelector(".thread")).not.toBeNull();
      expect(container.textContent).toContain("Lance les tests");
      expect(container.querySelector(".composer .composer-input")).not.toBeNull();
    });
  });

  test("an order typed in the composer goes to the handler it was given", async () => {
    const sent: string[] = [];
    await withPanel(
      createElement(PhoneAssistant, { ...base, onSend: async (text) => void sent.push(text) }),
      async (container) => {
        const field = container.querySelector<HTMLElement>(".composer-input")!;
        type(field, "/help est une commande");
        // The state of the field settles before the key is pressed.
        await new Promise((resolve) => setTimeout(resolve, 30));
        field.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(sent).toEqual(["/help est une commande"]);
        // The field is emptied once the order is on its way.
        expect((field as HTMLTextAreaElement).value).toBe("");
      },
    );
  });

  test("the proposal of the assistant and the cards of approval are drawn there", async () => {
    const decided: Array<[string, boolean]> = [];
    const resolved: Array<[string, string]> = [];
    const proposal: PendingProposal = {
      id: "p1",
      kind: "create",
      title: "Balayage quotidien",
      what: "create",
      detail: "Chaque jour à 09:00",
      proposedAt: Date.now(),
      // The card waits against the live clock: ten minutes from now.
      expiresAt: Date.now() + 600_000,
    };
    await withPanel(
      createElement(PhoneAssistant, {
        ...base,
        pendingProposal: proposal,
        approvals: [approval("a1", "s1")],
        onDecideProposal: async (id, accepted) => void decided.push([id, accepted]),
        onResolveApproval: async (id, decision) => void resolved.push([id, decision]),
      }),
      async (container) => {
        expect(container.querySelector(".nod-action-card")).not.toBeNull();
        expect(container.querySelector(".approval")).not.toBeNull();
        // The two decisions answer at once, with the handler of the console.
        await tap(container, ".nod-action-card .btn-go");
        await tap(container, ".approval .btn-go");
        expect(decided).toEqual([["p1", true]]);
        expect(resolved).toEqual([["a1", "allow"]]);
      },
    );
  });
});

describe("the settings page of the phone", () => {
  test("names the page and draws the column it was given", async () => {
    await withPanel(
      createElement(PhoneSettings, null, createElement("p", { className: "probe-settings" }, "THE-COLUMN")),
      (container) => {
        expect(container.querySelector("h2")!.textContent).toBe(tr("fr", "settings"));
        expect(container.querySelector(".probe-settings")).not.toBeNull();
      },
    );
  });

  test("the entry of the usage is drawn at rest, and calls the opening it was given", async () => {
    let opened = 0;
    await withPanel(
      createElement(
        PhoneSettings,
        { onOpenUsage: () => (opened += 1) },
        createElement("p", { className: "probe-settings" }, "THE-COLUMN"),
      ),
      async (container) => {
        // Seen at rest: the row carries the name of the view of the console.
        const entry = container.querySelector(".phone-more-entry");
        expect(entry).not.toBeNull();
        expect(entry!.querySelector(".phone-more-entry-label")!.textContent).toBe(tr("fr", "usageTitle"));
        await tap(container, ".phone-more-entry");
        expect(opened).toBe(1);
      },
    );
    // No opening handed: no row at all (the Mac never draws one).
    await withPanel(
      createElement(PhoneSettings, null, createElement("p", { className: "probe-settings" }, "THE-COLUMN")),
      (container) => {
        expect(container.querySelector(".phone-more-entry")).toBeNull();
      },
    );
  });
});

describe("the row Notifications of the phone settings", () => {
  const column = createElement("p", { className: "probe-settings" }, "THE-COLUMN");

  /** The row drawn for one state, in one language, from the outside of a browser. */
  const drawn = (state: PushState, lang: UiLang): string =>
    renderToStaticMarkup(createElement(LangProvider, { lang }, createElement(PhoneSettings, { push: state }, column)))
      .replaceAll("&#x27;", "'");

  test("each state has its sentence, in French and in English", () => {
    const sentences: Array<[PushState, string, string]> = [
      ["unsupported", "ne peut pas recevoir de notifications push", "cannot receive push notifications"],
      ["insecure", "L'adresse doit commencer par https:", "The address must start with https:"],
      ["denied", "réautorise-les", "allow them again"],
      ["off", "sont éteintes sur ce Mac", "are off on this Mac"],
      ["off_for_the_phone", "pas encore abonné", "not subscribed"],
      ["on", "reçoit les notifications", "receives the notifications"],
    ];
    for (const [state, fr, en] of sentences) {
      expect(drawn(state, "fr")).toContain(fr);
      expect(drawn(state, "en")).toContain(en);
    }
  });

  test("a page that is not secure offers nothing, and names https alone", async () => {
    await withPanel(createElement(PhoneSettings, { push: "insecure" }, column), (container) => {
      expect(container.querySelector(".phone-push-row")).not.toBeNull();
      expect(container.querySelector(".phone-push-row button")).toBeNull();
    });
  });

  test("a phone that is not subscribed is offered the one action, and it calls the handler it was given", async () => {
    let turnedOn = 0;
    let turnedOff = 0;
    await withPanel(
      createElement(PhoneSettings, { push: "off_for_the_phone", onPushTurnOn: () => (turnedOn += 1) }, column),
      async (container) => {
        const button = container.querySelector(".phone-push-row button");
        expect(button!.textContent).toBe(tr("fr", "pushTurnOn"));
        await tap(container, ".phone-push-row button");
        expect(turnedOn).toBe(1);
        expect(turnedOff).toBe(0);
      },
    );
    await withPanel(
      createElement(PhoneSettings, { push: "on", onPushTurnOff: () => (turnedOff += 1) }, column),
      async (container) => {
        expect(container.querySelector(".phone-push-row button")!.textContent).toBe(tr("fr", "pushTurnOff"));
        await tap(container, ".phone-push-row button");
        expect(turnedOff).toBe(1);
        expect(turnedOn).toBe(1);
      },
    );
  });

  test("a phone that cannot be served (the daemon did not answer) says so and keeps no button", async () => {
    await withPanel(
      createElement(PhoneSettings, { push: "on", pushUnread: true }, column),
      (container) => {
        expect(container.textContent).toContain(tr("fr", "pushUnread"));
        expect(container.querySelector(".phone-push-row button")).toBeNull();
      },
    );
  });

  test("a browser that could not subscribe is named, in French and in English, and offers nothing", () => {
    const drawnRefused = (lang: UiLang): string =>
      renderToStaticMarkup(
        createElement(LangProvider, { lang }, createElement(PhoneSettings, { push: "off_for_the_phone", pushBrowserRefused: true }, column)),
      ).replaceAll("&#x27;", "'");
    const fr = drawnRefused("fr");
    expect(fr).toContain("Ce navigateur n'a pas pu s'abonner. Essaie hors navigation privée.");
    expect(fr).not.toContain(tr("fr", "pushTurnOn"));
    const en = drawnRefused("en");
    expect(en).toContain("This browser could not subscribe. Try outside private browsing.");
    expect(en).not.toContain(tr("en", "pushTurnOn"));
  });

  test("a refusal of the browser after the tap names the browser, not a silence of the daemon", async () => {
    // The page of a private window: a secure context, an API of push that exists, and a browser
    // that refuses the subscription once the permission was granted. The row reads the phone
    // itself (a paired token), the tap runs the real client, and the sentence names the browser.
    const winAny = win as unknown as Record<string, unknown>;
    const savedFetch = globalAny.fetch;
    const savedNotification = globalAny.Notification;
    Object.defineProperty(win, "isSecureContext", { value: true, configurable: true });
    winAny.PushManager = class {};
    winAny.Notification = {
      permission: "default",
      requestPermission: async () => {
        throw new Error("the Push API is not available in a private window");
      },
    };
    globalAny.Notification = winAny.Notification;
    Object.defineProperty(win.navigator, "serviceWorker", {
      value: { ready: Promise.resolve(null), getRegistration: async () => null },
      configurable: true,
    });
    const askedUrls: string[] = [];
    globalAny.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      askedUrls.push(url);
      const body = url.endsWith("/api/push/public-key")
        ? JSON.stringify({ publicKey: "B-public-key-of-the-test" })
        : JSON.stringify({});
      return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    win.localStorage.setItem("thinnytt_device_token", "tdv_browser-refused");
    try {
      await withPanel(createElement(PhoneSettings, null, column), async (container) => {
        // The row read the phone itself: not subscribed, and the one action is offered.
        const button = await waitForIn(container, ".phone-push-row button");
        expect(button!.textContent).toBe(tr("fr", "pushTurnOn"));
        await tap(container, ".phone-push-row button");
        await waitForText(container, "Ce navigateur n'a pas pu s'abonner");
        expect(container.querySelector(".phone-push-row button")).toBeNull();
        expect(container.textContent).not.toContain(tr("fr", "pushUnread"));
        // The browser failed before anything reached the route: the daemon was asked for the key
        // alone, never for the subscription.
        expect(askedUrls.some((url) => url.endsWith("/api/push/subscribe"))).toBe(false);
      });
    } finally {
      globalAny.fetch = savedFetch as typeof fetch;
      if (savedNotification === undefined) delete globalAny.Notification;
      else globalAny.Notification = savedNotification;
      win.localStorage.removeItem("thinnytt_device_token");
      delete winAny.PushManager;
      delete winAny.Notification;
      delete (win.navigator as unknown as Record<string, unknown>).serviceWorker;
      delete winAny.isSecureContext;
    }
  });
});

describe("the project of a session, on the phone", () => {
  const pageProps = (onOpenProject?: (projectId: string) => void) => ({
    goalDefaults: DEFAULT_SETTINGS,
    session: session("s1", "completed", { projectId: "p1", projectName: "Delta" }),
    messages: [],
    approvals: [],
    diff: "",
    streamingText: "",
    onCancelSession: noop,
    onRetrySession: asyncNoop,
    onCloseSession: asyncNoop,
    onReopenSession: asyncNoop,
    onArchiveSession: asyncNoop,
    onResolveApproval: asyncNoop,
    ...(onOpenProject ? { onOpenProject } : {}),
  });

  test("the name of the project becomes a control that calls the opening it was given", async () => {
    const opened: string[] = [];
    await withPanel(
      createElement(SessionPage, pageProps((projectId) => opened.push(projectId))),
      async (container) => {
        const control = container.querySelector(".session-project");
        expect(control).not.toBeNull();
        expect(control!.textContent).toBe("Delta");
        await tap(container, ".session-project");
        expect(opened).toEqual(["p1"]);
      },
    );
  });

  test("without the way, the project reads as it has always read on the Mac", async () => {
    await withPanel(createElement(SessionPage, pageProps()), (container) => {
      // No control, the name plain at the head of the line of the facts: the markup the Mac has
      // always drawn (the line goes on with the agent and the hour the daemon gave).
      expect(container.querySelector(".session-project")).toBeNull();
      expect(container.querySelector(".session-meta-facts")!.textContent?.startsWith("Delta · ZCode")).toBe(true);
    });
  });
});
