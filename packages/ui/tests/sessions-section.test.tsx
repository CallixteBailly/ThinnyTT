import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectRecord, SessionDiagnosis, SessionRecord, SessionStatus } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import type { UiSession } from "../src/api";
import { ActionsTab } from "../src/components/report/ActionsTab";
import { SessionRow, SessionsSection } from "../src/components/report/SessionsSection";
import { SESSION_STATES, listedSessions, sessionState, sessionsByState } from "../src/sessionsSection";

const AT = "2026-12-18T10:00:00.000Z";
const NOW = Date.parse("2026-12-18T11:00:00.000Z");
const noop = () => undefined;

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

/** The text a chip of the legend says, by its state. */
const legend = (html: string, state: string): string | undefined =>
  html.match(new RegExp(`class="kstate is-${state}(?: is-zero)?"[^>]*>(.*?)</span>`))?.[1]?.replace(/<[^>]+>/g, "");

/** The markup of the row of a session, from its opening to its close. */
const rowOf = (html: string, title: string): string => {
  const at = html.indexOf(title);
  expect(at).toBeGreaterThan(0);
  return html.slice(html.lastIndexOf("<li", at), html.indexOf("</li>", at) + 5);
};

describe("the state of a session for its owner", () => {
  test.each([
    ["running", "running"],
    ["waiting_approval", "waiting"],
    ["error", "error"],
    ["completed", "done"],
    ["idle", "done"],
    ["archived", "done"],
  ] as const)("reads %s as %s", (status, state) => {
    expect(sessionState(session("s", status))).toBe(state);
  });

  test("leaves the archived sessions to the archive", () => {
    const kept = session("a", "idle");
    const byFlag = session("b", "completed", { archivedAt: AT });
    const byStatus = session("c", "archived");
    expect(listedSessions([kept, byFlag, byStatus]).map((item) => item.id)).toEqual(["a"]);
  });

  test("ranks the sessions in four groups, the latest first in each", () => {
    const byState = sessionsByState([
      session("old", "error", { lastActivityAt: "2026-12-17T10:00:00.000Z" }),
      session("new", "error", { lastActivityAt: "2026-12-18T10:30:00.000Z" }),
      session("run", "running"),
      session("done", "completed"),
    ]);
    expect(Object.keys(byState)).toEqual([...SESSION_STATES]);
    expect(byState.error.map((item) => item.id)).toEqual(["new", "old"]);
    expect(byState.running.map((item) => item.id)).toEqual(["run"]);
    expect(byState.waiting).toEqual([]);
    expect(byState.done.map((item) => item.id)).toEqual(["done"]);
  });
});

const quota: SessionDiagnosis = { kind: "quota", resetAt: null, retry: null };
const finished = Array.from({ length: 40 }, (_, index) => session(`d${index}`, index % 2 ? "completed" : "idle"));
const sessions: UiSession[] = [
  session("e1", "error", { title: "Briefing quotidien", diagnosis: quota }),
  session("e2", "error", { title: "Test Outlook" }),
  session("r1", "running", { title: "Refonte du projet" }),
  ...finished,
];

const render = (lang: "fr" | "en", list: UiSession[] = sessions, failure: string | null = null, showSubagents = false) =>
  renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(SessionsSection, { sessions: list, showSubagents, onShowSubagentsChange: noop, retryingSessions: {}, busy: false, failure, onOpen: noop, onResume: noop, onDelete: noop }),
    ),
  ).replaceAll("&#x27;", "'");

describe("the sessions of a project, drawn", () => {
  test("counts each state in its colour at the head", () => {
    const html = render("fr");
    expect(legend(html, "running")).toBe("1 En cours");
    expect(legend(html, "waiting")).toBe("0 En attente d'accord");
    expect(legend(html, "error")).toBe("2 À reprendre");
    expect(legend(html, "done")).toBe("40 Terminées");
    // A state nothing waits in stays readable but quiet.
    expect(html).toContain('class="kstate is-waiting is-zero"');
    expect(html).not.toContain('class="kstate is-error is-zero"');
  });

  test("draws a group for each state that has a session, in the order of the states", () => {
    const html = render("fr");
    expect(html.match(/<h2 id="ksess-/g)?.length).toBe(3);
    expect(html.indexOf('id="ksess-running"')).toBeLessThan(html.indexOf('id="ksess-error"'));
    expect(html.indexOf('id="ksess-error"')).toBeLessThan(html.indexOf('id="ksess-done"'));
    expect(html).not.toContain("ksess-waiting");
    // The count of a group wears the colour of its state.
    expect(html).toMatch(/id="ksess-error"[\s\S]{0,200}?class="journal-count is-error"[\s\S]{0,20}?2</);
  });

  test("shows the first finished sessions and says how many more there are", () => {
    const html = render("fr");
    // One at work, two to resume, and the first twelve of the forty over.
    expect(html.match(/<li class="jrow/g)?.length).toBe(15);
    expect(html).toContain("Afficher les 28 autres");
  });

  test("says why a session stopped, and offers to resume it", () => {
    const html = render("fr");
    expect(html).toContain("la limite du plan a été atteinte");
    expect(html.match(/>Reprendre</g)?.length).toBe(2);
    // A finished session has nothing to resume.
    expect(rowOf(html, "Title d0")).not.toContain("Reprendre");
    expect(rowOf(html, "Title d0")).toContain(">Supprimer<");
  });

  test("refuses to delete a session whose turn runs, and says when it can be", () => {
    const row = rowOf(render("fr"), "Refonte du projet");
    expect(row).toMatch(/<button[^>]*disabled=""[^>]*>Supprimer<\/button>/);
    expect(row).toContain("Supprimable quand son tour sera fini.");
  });

  test("names the session of each delete button for assistive technology", () => {
    expect(render("fr")).toContain('aria-label="Supprimer la session Briefing quotidien"');
  });

  test("keeps a session its owner closed among those to resume, and says it was closed", () => {
    const html = render("fr", [session("e1", "error", { closedAt: AT })]);
    expect(legend(html, "error")).toBe("1 À reprendre");
    expect(rowOf(html, "Title e1")).toMatch(/jrow-meta">[^<]* · fermée</);
    expect(rowOf(html, "Title e1")).toContain(">Reprendre<");
  });

  test("offers nothing to run again for a session of an agent ThinnyTT reads alone", () => {
    const html = render("fr", [
      session("c1", "error", { agentType: "codex", title: "Configurer le dossier" }),
      session("c2", "completed", { agentType: "codex", title: "Guide du contributeur" }),
      session("e1", "error", { title: "Test Outlook" }),
    ]);
    const failed = rowOf(html, "Configurer le dossier");
    // The row can be opened and deleted: neither runs a turn in Codex.
    expect(failed).toContain("Codex");
    expect(failed).toContain(">Ouvrir<");
    expect(failed).toContain(">Supprimer<");
    expect(failed).not.toContain("Reprendre");
    expect(rowOf(html, "Guide du contributeur")).not.toContain("Reprendre");
    // A session of an agent ThinnyTT drives keeps its button.
    expect(rowOf(html, "Test Outlook")).toContain(">Reprendre<");
    expect(html.match(/>Reprendre</g)?.length).toBe(1);
  });

  test("says the same in English", () => {
    const html = render("en");
    expect(legend(html, "error")).toBe("2 To resume");
    expect(html).toContain("Show 28 more");
    expect(html.match(/>Resume</g)?.length).toBe(2);
    expect(html).toContain("Can be deleted once its turn is over.");
  });

  test("says a project holds no session, rather than drawing empty groups", () => {
    for (const list of [[], [session("a", "archived")]]) {
      const html = render("fr", list);
      expect(html).toContain("Aucune session pour ce projet.");
      expect(html).not.toContain("<h2");
    }
  });

  test("shows a failure of the daemon under the list", () => {
    expect(render("fr", sessions, "HTTP 500")).toMatch(/t-error">[^<]*HTTP 500/);
  });
});

describe("the switch of the subagents", () => {
  const switchTest = (lang: "fr" | "en", show: boolean) =>
    renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang },
        createElement(SessionsSection, {
          sessions: [session("r", "running")],
          showSubagents: show,
          onShowSubagentsChange: noop,
          retryingSessions: {},
          busy: false,
          failure: null,
          onOpen: noop,
          onResume: noop,
          onDelete: noop,
        }),
      ),
    );

  test("draws the switch of the settings at the head, checked when the setting is on", () => {
    const off = switchTest("fr", false);
    expect(off).toContain('role="switch"');
    expect(off).not.toContain('checked=""');
    expect(off).toContain("Afficher les sous-agents");
    // The label names the control and acts on it when clicked, as in the settings.
    const forId = off.match(/for="([^"]+)"[^>]*>Afficher les sous-agents/)?.[1];
    expect(forId).toBeTruthy();
    expect(off).toContain(`id="${forId}"`);
    const on = switchTest("en", true);
    expect(on).toContain('role="switch"');
    expect(on).toContain('checked=""');
    expect(on).toContain("Show subagents");
  });

  test("hands the checked state of its change to the shell", () => {
    // The renderer of the suite draws on the server, where no change event can be fired: the
    // wiring is pinned in the source, as the guard of the event is in subagents-lists.test.tsx.
    const source = readFileSync(new URL("../src/components/report/SessionsSection.tsx", import.meta.url), "utf8");
    expect(source).toContain("onShowSubagentsChange(event.target.checked)");
  });

  test("with the switch on, the line of meta of a child begins with the word of a subagent", () => {
    const mother = session("mother", "running");
    const child = session("child", "running", { parentNativeId: "native-mother", child: true });
    const html = render("fr", [mother, child], null, true);
    expect(rowOf(html, "Title child")).toMatch(/jrow-meta">Sous-agent · /);
    expect(rowOf(html, "Title mother")).not.toContain("Sous-agent");

    const en = render("en", [mother, child], null, true);
    expect(rowOf(en, "Title child")).toMatch(/jrow-meta">Subagent · /);
    expect(rowOf(en, "Title mother")).not.toContain("Subagent");
  });
});

describe("the row of a session", () => {
  const renderRow = (lang: "fr" | "en", extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      createElement(LangProvider, { lang }, createElement(SessionRow, { state: "error", session: sessions[0]!, nowMs: NOW, confirm: false, busy: false, retrying: false, onOpen: noop, onResume: noop, onDelete: noop, onCancelDelete: noop, ...extra })),
    ).replaceAll("&#x27;", "'");

  test("deletes on a second click, and says what goes and what stays", () => {
    const quiet = renderRow("fr");
    expect(quiet).toContain(">Supprimer<");
    expect(quiet).not.toContain("Confirmer la suppression");

    const asked = renderRow("fr", { confirm: true });
    expect(asked).toMatch(/btn-danger"[^>]*>Confirmer la suppression<\/button>/);
    expect(asked).toContain(">Annuler<");
    // The ask is told as it comes, so it is heard too.
    expect(asked).toMatch(/role="status"[^>]*>La session quitte ThinnyTT\. Son historique dans ZCode n'est pas touché\./);
  });

  test("waits while the last order runs again, and while a write runs", () => {
    expect(renderRow("fr", { retrying: true })).toMatch(/<button[^>]*disabled=""[^>]*>Reprise…<\/button>/);
    expect(renderRow("fr", { busy: true })).toMatch(/<button[^>]*disabled=""[^>]*>Reprendre<\/button>/);
  });
});

describe("the tab Actions", () => {
  const project: ProjectRecord = { id: "p", name: "Delta", path: "/tmp/delta", defaultAgent: "zcode", gitBranch: null, instructions: "", createdAt: AT, updatedAt: AT };
  const renderTab = (lang: "fr" | "en", list: UiSession[]) =>
    renderToStaticMarkup(
      createElement(LangProvider, { lang }, createElement(ActionsTab, { project, refreshKey: 0, sessions: list, retryingSessions: {}, onSelectSession: noop, onResume: noop, onDelete: noop })),
    ).replaceAll("&#x27;", "'");

  test("opens on its board, and counts on Sessions what is to resume", () => {
    const html = renderTab("fr", sessions);
    expect(html.match(/class="ptab is-on"[^>]*>Actions<\/button>/g)?.length).toBe(1);
    expect(html).toMatch(/aria-label="Sessions, 2 à reprendre"[^>]*>Sessions<span class="ptab-count is-alert">2<\/span><\/button>/);
    // The board stays the section shown first: its line to create is there.
    expect(html).toContain("Une action à faire");
  });

  test("counts nothing on Sessions when nothing is to resume", () => {
    const html = renderTab("en", [session("r", "running"), session("d", "completed")]);
    expect(html).toMatch(/aria-label="Sessions"[^>]*>Sessions<\/button>/);
    expect(html).not.toContain("ptab-count");
  });
});
