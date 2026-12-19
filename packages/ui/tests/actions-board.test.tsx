import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectAction, ProjectActionsView, SessionRecord, SessionStatus } from "@thinnytt/shared";
import type { UiSession } from "../src/api";
import { LangProvider } from "../src/i18n";
import { ActionsBoard, cardDetails } from "../src/components/report/ActionsBoard";
import { columnOf, readDraggedAction } from "../src/actionsBoard";
import { BOARD_RESTING_SHOWN, sessionsOnBoard } from "../src/sessionsSection";

const action = (id: string, status: ProjectAction["status"], position: number, extra: Partial<ProjectAction> = {}): ProjectAction => ({
  id, projectId: "p", title: `Title ${id}`, details: "", status, stage: null, branch: null, sessionId: null, position,
  createdAt: "2026-12-16T10:00:00.000Z", updatedAt: "2026-12-16T10:00:00.000Z", doneAt: null, ...extra,
});

const AT = "2026-12-18T10:00:00.000Z";
/** After the opening: the instant of a state that came once the session began. */
const LATER = "2026-12-18T10:30:00.000Z";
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
    createdAt: AT,
    updatedAt: AT,
    lastActivityAt: AT,
    ...extra,
  }) as UiSession;

/** The markup of one column of the board, from its head to the head of the column that follows. */
const column = (html: string, status: string): string => {
  const from = html.indexOf(`id="kcol-${status}"`);
  expect(from).toBeGreaterThan(0);
  const next = html.indexOf('id="kcol-', from + 1);
  return html.slice(from, next < 0 ? html.length : next);
};

/** The markup of the card of one session, from its opening to its close. */
const sessionCard = (html: string, title: string): string => {
  const at = html.indexOf(title);
  expect(at).toBeGreaterThan(0);
  return html.slice(html.lastIndexOf("<li", at), html.indexOf("</li>", at) + 5);
};

describe("the details of a card", () => {
  test("keep a French elision whole, so the cut of the card falls between two words", () => {
    expect(cardDetails("Relire le plan 4, monter l'onglet")).toBe("Relire le plan 4, monter l'\u2060onglet");
    expect(cardDetails("Deux colonnes de cartes")).toBe("Deux colonnes de cartes");
  });
});

describe("the columns and the drag the board reads", () => {
  const board = [action("a", "todo", 0), action("b", "todo", 1), action("c", "doing", 0)];

  test("gives the cards of a column by place", () => {
    expect(columnOf(board, "todo").map((item) => item.id)).toEqual(["a", "b"]);
  });

  test("reads the id of the card dragged, and nothing from another drag", () => {
    expect(readDraggedAction({ dataTransfer: { types: ["application/x-thinny-action"], getData: () => "a" } })).toBe("a");
    expect(readDraggedAction({ dataTransfer: { types: ["text/plain"], getData: () => "a" } })).toBeNull();
  });
});

describe("the sessions the board draws", () => {
  test("puts what runs, waits or stopped in En cours, in that order, the latest first in each", () => {
    const board = sessionsOnBoard(
      [
        session("old", "error", { lastActivityAt: "2026-12-17T10:00:00.000Z" }),
        session("new", "error"),
        session("wait", "waiting_approval"),
        session("run2", "running", { lastActivityAt: "2026-12-18T10:30:00.000Z" }),
        session("run1", "running"),
      ],
      new Set(),
    );
    expect(board.doing.map((item) => item.id)).toEqual(["run2", "run1", "wait", "new", "old"]);
    expect(board.review).toEqual([]);
  });

  test("puts a session at rest that stayed open in En revue, the latest first, once it began", () => {
    const board = sessionsOnBoard(
      [
        session("older", "idle", { statusSince: LATER, lastActivityAt: "2026-12-17T10:00:00.000Z" }),
        session("newer", "completed", { statusSince: LATER }),
        // The daemon writes the instant of the opening as the one of its state: a session opened and never
        // used ("Session ready") keeps the two equal, and has nothing to read.
        session("never", "idle", { statusSince: AT }),
        session("older still", "idle", { statusSince: null }),
      ],
      new Set(),
    );
    expect(board.review.map((item) => item.id)).toEqual(["newer", "older"]);
    expect(board.doing).toEqual([]);
  });

  test("leaves out a closed or archived session, and one an action carries", () => {
    const board = sessionsOnBoard(
      [
        session("closed", "running", { closedAt: AT }),
        session("archived", "running", { archivedAt: AT }),
        session("gone", "archived"),
        session("carried", "running"),
        session("free", "running"),
      ],
      new Set(["carried"]),
    );
    expect(board.doing.map((item) => item.id)).toEqual(["free"]);
  });

  test("says how many sessions at rest a full column lists", () => {
    expect(BOARD_RESTING_SHOWN).toBeGreaterThan(0);
  });
});

describe("the board with the sessions of the project", () => {
  const view: ProjectActionsView = {
    actions: [action("a", "todo", 0), action("b", "doing", 0, { sessionId: "s-carried" }), action("d", "review", 0)],
    doneMore: 0,
    sessions: [],
  };
  const sessions: UiSession[] = [
    session("s-carried", "running", { title: "Carried by a card" }),
    session("s-run", "running", { title: "Monid setup and HTML CRM", progressText: "Écrit le schéma" }),
    session("s-wait", "waiting_approval", { title: "Refonte du projet", agentType: "claude" }),
    session("s-err", "error", { title: "Briefing quotidien" }),
    session("s-rest", "idle", { title: "Implémente un système BYOK", statusSince: LATER, lastSummary: "## Constat important avant de coder" }),
    session("s-closed", "running", { closedAt: AT, title: "Closed one" }),
    session("s-fresh", "idle", { title: "Never began", statusSince: AT }),
  ];
  const noop = () => undefined;
  const render = (lang: "fr" | "en") =>
    renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang },
        createElement(ActionsBoard, {
          view,
          sessions,
          list: false,
          busyId: null,
          onDrop: noop,
          onLaunch: noop,
          onOpen: noop,
          onEdit: noop,
          onDelete: noop,
          onResumeSession: noop,
          onCloseSession: noop,
          onDeleteSession: noop,
          onShowSessions: noop,
        }),
      ),
    ).replaceAll("&#x27;", "'");

  test("draws a card by session in En cours: what runs, what waits, what is to resume, after the cards of actions", () => {
    const html = render("fr");
    const doing = column(html, "doing");
    // The card of the action comes first, then a card by session; the one the action carries is not drawn twice.
    expect(doing.indexOf("Title b")).toBeLessThan(doing.indexOf("Monid setup and HTML CRM"));
    expect(doing.indexOf("Monid setup and HTML CRM")).toBeLessThan(doing.indexOf("Refonte du projet"));
    expect(doing.indexOf("Refonte du projet")).toBeLessThan(doing.indexOf("Briefing quotidien"));
    expect(html).not.toContain("Carried by a card");
    expect(html).not.toContain("Closed one");
    expect(html).not.toContain("Never began");
    // The head counts the sessions with the cards of actions.
    expect(doing).toMatch(/id="kcol-doing"[^>]*>En cours<span class="report-count">4<\/span>/);
    expect(html.match(/<li class="kcard/g)?.length).toBe(7);
  });

  test("gives each session card its state in colour, what it writes, its agent, and what can be done of it", () => {
    const html = render("fr");
    const run = sessionCard(html, "Monid setup and HTML CRM");
    expect(run).toMatch(/class="kcard kcard-session"/);
    expect(run).toContain('class="kstate is-running"');
    expect(run).toContain("Écrit le schéma");
    expect(run).toContain("ZCode");
    expect(run).toContain("Ouvrir");
    expect(run).toContain("Supprimer la session Monid setup and HTML CRM");
    expect(run).not.toContain("Reprendre");
    expect(run).not.toContain("Fermer");

    const wait = sessionCard(html, "Refonte du projet");
    expect(wait).toContain('class="kstate is-waiting"');
    expect(wait).toContain(">Claude</span>");
    expect(wait).toContain("En attente d'accord");

    const error = sessionCard(html, "Briefing quotidien");
    expect(error).toContain('class="kstate is-error"');
    expect(error).toContain("À reprendre");
    expect(error).toContain("Reprendre");
  });

  test("keeps the title of a session card on the whole width of the card: its chip comes in its line of marks", () => {
    // Beside the title, the chip of the state folded a long order word by word in a narrow column.
    const run = sessionCard(render("fr"), "Monid setup and HTML CRM");
    expect(run).toMatch(/<div class="kcard-title"><span class="kcard-name"[^>]*>Monid setup and HTML CRM<\/span><\/div>/);
    expect(run).toMatch(/<div class="kcard-meta"><span class="kstate is-running">/);
  });

  test("puts a session at rest in En revue, where it can be closed, and says nothing in English it says in French", () => {
    const fr = render("fr");
    const review = column(fr, "review");
    const rest = sessionCard(review, "Implémente un système BYOK");
    expect(rest).toContain('class="kstate is-done"');
    expect(rest).toContain("Terminée");
    expect(rest).toContain("Constat important avant de coder");
    expect(rest).toContain("Fermer");
    expect(rest).toContain("Ouvrir");
    expect(review).toMatch(/id="kcol-review"[^>]*>En revue<span class="report-count">2<\/span>/);

    const en = render("en");
    expect(sessionCard(en, "Monid setup and HTML CRM")).toContain("In progress");
    expect(sessionCard(en, "Refonte du projet")).toContain("Waiting for your approval");
    expect(sessionCard(en, "Briefing quotidien")).toContain("To resume");
    expect(column(en, "review")).toContain("Close");
  });

  test("lets the card of an action wear the state of its session in colour, in the place of its dot", () => {
    const html = render("fr");
    const card = html.slice(html.indexOf("Title b") - 200, html.indexOf("</li>", html.indexOf("Title b")));
    expect(card).toContain('class="kstate is-running"');
    // The bare dot of a session at rest is gone: the only mark is the one of the chip.
    expect(card).not.toContain('<span class="dot dot-running"');
  });

  test("lists a full column of sessions at rest in part, and says how many more it holds", () => {
    const resting = Array.from({ length: BOARD_RESTING_SHOWN + 3 }, (_, index) =>
      session(`r${index}`, "idle", { statusSince: LATER, title: `At rest ${index}` }),
    );
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(ActionsBoard, {
          view,
          sessions: [...sessions, ...resting],
          list: false,
          busyId: null,
          onDrop: noop,
          onLaunch: noop,
          onOpen: noop,
          onEdit: noop,
          onDelete: noop,
          onResumeSession: noop,
          onCloseSession: noop,
          onDeleteSession: noop,
          onShowSessions: noop,
        }),
      ),
    ).replaceAll("&#x27;", "'");
    const review = column(html, "review");
    expect(review.match(/class="kcard kcard-session"/g)?.length).toBe(BOARD_RESTING_SHOWN);
    expect(review).toContain("et 4 autres sessions");
    expect(column(html, "doing")).toContain('<span class="report-count">4</span>');
  });
});

describe("the board, drawn", () => {
  const view: ProjectActionsView = {
    actions: [
      action("a", "todo", 0, { details: "Two columns of cards" }),
      action("b", "review", 0, { sessionId: "s1", stage: "tests", branch: "feat/tab" }),
      action("c", "done", 0, { doneAt: "2026-12-16T10:00:00.000Z" }),
    ],
    doneMore: 4,
    sessions: [{ id: "s1", status: "idle", lastActivityAt: "2026-12-16T10:00:00.000Z" }],
  };
  const noop = () => undefined;
  const render = (lang: "fr" | "en", list: boolean) =>
    renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang },
        createElement(ActionsBoard, { view, list, busyId: null, onDrop: noop, onLaunch: noop, onOpen: noop, onEdit: noop, onDelete: noop }),
      ),
    ).replaceAll("&#x27;", "'");

  test("draws four columns, a card by action, and says what done holds beyond", () => {
    const html = render("fr", false);
    for (const name of ["À faire", "En cours", "En revue", "Fait"]) expect(html).toContain(name);
    expect(html.match(/<li class="kcard/g)?.length).toBe(3);
    // A finished action wears the check of the console, and an empty column says what goes there.
    expect(html).toMatch(/class="kcard is-done"[^>]*><div class="kcard-title"><svg[^>]*class="kcard-check"/);
    expect(html).not.toMatch(/class="kcard"[^>]*><div class="kcard-title"><svg/);
    // The column En cours holds nothing here and says what to do; the second empty line is what
    // Fait holds beyond.
    expect(html).toContain("Rien en cours. Glisse une action ici, ou lance-la.");
    expect(html.match(/class="kcol-empty"/g)?.length).toBe(2);
    expect(html).toContain("Title a");
    expect(html).toContain("feat/tab");
    expect(html.match(/Marquer fait/g)?.length).toBe(1);
    expect(html.match(/Supprimer/g)?.length).toBe(3);
    expect(html).toContain("et 4 de plus en Fait");
  });

  test("draws the same actions in one table when asked", () => {
    const html = render("en", true);
    expect(html).toContain("<table");
    expect(html).toContain("Title b");
    expect(html).toContain("In review");
  });
});
