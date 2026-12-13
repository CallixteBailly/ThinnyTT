import { describe, expect, test } from "bun:test";
import { tr, type TKey, type Translate, type UiLang } from "../src/i18n";
import { headSubtitle, type HeadView } from "../src/headSubtitle";

/** A translator bound to one language, like the components receive one. */
function translator(lang: UiLang): Translate {
  return (key: TKey, vars?: Record<string, string | number>) => tr(lang, key, vars);
}

describe("The subtitle of the centre header", () => {
  test("dashboard: the open count first, then the states that need the reader, only above zero", () => {
    const view: HeadView = { kind: "dashboard", open: 18, running: 5, waiting: 2, failed: 2 };
    expect(headSubtitle(view, translator("fr"))).toBe(
      "18 sessions · 5 en cours · 2 à valider · 2 en échec"
    );
    expect(headSubtitle(view, translator("en"))).toBe(
      "18 sessions · 5 running · 2 waiting · 2 failed"
    );
  });

  test("dashboard: the open count alone when nothing runs, waits or fails", () => {
    const view: HeadView = { kind: "dashboard", open: 18, running: 0, waiting: 0, failed: 0 };
    expect(headSubtitle(view, translator("fr"))).toBe("18 sessions");
  });

  test("dashboard: one session in the singular", () => {
    const view: HeadView = { kind: "dashboard", open: 1, running: 0, waiting: 0, failed: 0 };
    expect(headSubtitle(view, translator("fr"))).toBe("1 session");
    expect(headSubtitle(view, translator("en"))).toBe("1 session");
  });

  test("dashboard: no open session, no sentence", () => {
    const view: HeadView = { kind: "dashboard", open: 0, running: 0, waiting: 0, failed: 0 };
    expect(headSubtitle(view, translator("fr"))).toBe("");
  });

  test("schedules: the tasks, the active ones and the paused ones", () => {
    const view: HeadView = { kind: "schedules", total: 4, active: 3, paused: 1 };
    expect(headSubtitle(view, translator("fr"))).toBe("4 tâches · 3 actives · 1 en pause");
    expect(headSubtitle(view, translator("en"))).toBe("4 tasks · 3 active · 1 paused");
  });

  test("schedules: one task in the singular, and no empty part", () => {
    const view: HeadView = { kind: "schedules", total: 1, active: 1, paused: 0 };
    expect(headSubtitle(view, translator("fr"))).toBe("1 tâche · 1 active");
    expect(headSubtitle(view, translator("en"))).toBe("1 task · 1 active");
    expect(headSubtitle({ kind: "schedules", total: 0, active: 0, paused: 0 }, translator("fr"))).toBe("");
  });

  test("project: the open count, the total, and the running ones only above zero", () => {
    const view: HeadView = { kind: "project", open: 3, total: 7, running: 2 };
    expect(headSubtitle(view, translator("fr"))).toBe("3 ouvertes · 7 au total · 2 en cours");
    expect(headSubtitle(view, translator("en"))).toBe("3 open · 7 in total · 2 running");
    expect(headSubtitle({ kind: "project", open: 3, total: 7, running: 0 }, translator("fr"))).toBe(
      "3 ouvertes · 7 au total"
    );
    expect(headSubtitle({ kind: "project", open: 1, total: 1, running: 0 }, translator("fr"))).toBe(
      "1 ouverte · 1 au total"
    );
  });

  test("none: an empty string, the header then shows the title alone", () => {
    expect(headSubtitle({ kind: "none" }, translator("fr"))).toBe("");
    expect(headSubtitle({ kind: "none" }, translator("en"))).toBe("");
  });
});
