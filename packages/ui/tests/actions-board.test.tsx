import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectAction, ProjectActionsView } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { ActionsBoard, cardDetails } from "../src/components/report/ActionsBoard";
import { columnOf, readDraggedAction } from "../src/actionsBoard";

const action = (id: string, status: ProjectAction["status"], position: number, extra: Partial<ProjectAction> = {}): ProjectAction => ({
  id, projectId: "p", title: `Title ${id}`, details: "", status, stage: null, branch: null, sessionId: null, position,
  createdAt: "2026-12-16T10:00:00.000Z", updatedAt: "2026-12-16T10:00:00.000Z", doneAt: null, ...extra,
});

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
