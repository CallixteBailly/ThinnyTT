import { describe, expect, test } from "bun:test";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildSlimeState,
  type ApprovalRequest,
  type SessionRecord,
  type SessionStatus,
  type SlimeStatePayload,
} from "@thinnytt/shared";
import { dict, LangProvider, tr } from "../src/i18n";
import type { UiSession } from "../src/api";
import { FicheBoard, countByFilter, ficheFilterOf, groupFiches, orderFiches } from "../src/components/FicheBoard";
import { formatCost as formatContextCost } from "../src/components/chat/ContextView";
import { ConsoleShell } from "../src/components/ConsoleShell";
import { AssistantBand } from "../src/components/AssistantBand";
import { SessionFiche, formatCost, type SessionFicheProps } from "../src/components/SessionFiche";
import { SimpleBoard } from "../src/components/SimpleBoard";
import type { ProjectGroup } from "../src/projectUtils";
import { elapsedText, foldedSessions, formatElapsed, orderBands, worksOutside } from "../src/simpleBoard";

describe("The texts of the recap and of the two themes", () => {
  test("exist in French and in English", () => {
    const keys = [
      "recap",
      "recapOrder",
      "recapEnded",
      "recapSeeDetail",
      "themeSimple",
      "themeAdvanced",
      "dashboardTheme",
      "bandWaits",
      "bandWaitsFor",
      "bandFailed",
      "bandFailedWith",
      "bandRunningWith",
      "since",
      "elapsedSince",
      "elapsedSeconds",
      "elapsedMinutes",
      "elapsedHours",
      "elapsedDays",
      "doneOne",
      "doneMany",
      "idleOne",
      "idleMany",
      "listWaiting",
      "listFailed",
      "listRunning",
      "filterAll",
      "filterCompleted",
      "filterIdle",
      "ficheTurn",
      "ficheMessageOne",
      "ficheMessages",
      "deckEmpty",
      "lastTurnDuration",
      "sessionCost",
      "scheduleLastReport",
      "scheduleLastResult",
      "reportOpen",
      "reportWritten",
      "reportTimeline",
      "copyReport",
    ] as const;
    for (const key of keys) {
      expect(dict.fr[key], key).toBeDefined();
      expect(dict.en[key], key).toBeDefined();
    }
    expect(tr("fr", "recapSeeDetail")).toBe("Voir le détail");
    expect(tr("fr", "themeAdvanced")).toBe("Avancé");
    expect(tr("en", "bandFailedWith", { reason: "2 tests" })).toBe("Failed: 2 tests");
    expect(tr("fr", "doneMany", { n: 3 })).toBe("3 terminées");
    expect(tr("fr", "ficheMessages", { n: 12 })).toBe("12 messages");
    expect(tr("en", "ficheTurn", { d: "3 min 23" })).toBe("turn 3 min 23");
  });
});

function session(id: string, status: SessionStatus, overrides: Partial<SessionRecord> = {}): UiSession {
  return {
    id,
    projectId: null,
    projectName: "ThinnyTT",
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp",
    worktreePath: null,
    title: id,
    status,
    origin: "managed",
    lastSummary: "",
    missionId: null,
    closedAt: null,
    archivedAt: null,
    createdAt: "2026-12-05T08:00:00.000Z",
    updatedAt: "2026-12-05T09:00:00.000Z",
    lastActivityAt: "2026-12-05T09:00:00.000Z",
    statusSince: "2026-12-05T08:30:00.000Z",
    ...overrides,
  };
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const translate = (lang: "fr" | "en") => (key: Parameters<typeof tr>[2], vars?: Record<string, unknown>) =>
  tr(lang, key, vars);

function group(name: string, sessions: UiSession[]): ProjectGroup {
  return {
    key: `p-${name}`,
    project: null,
    name,
    path: `/tmp/${name.toLowerCase()}`,
    gitBranch: null,
    openSessions: sessions,
    allSessions: sessions,
    runningCount: sessions.filter((s) => s.status === "running").length,
    errorCount: sessions.filter((s) => s.status === "error").length,
    latestOpenActivityMs: 0,
  };
}

function renderBoard(sessions: UiSession[], approvals: ApprovalRequest[] = []): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(SimpleBoard, {
        sessions,
        approvals,
        lang: "fr",
        retryingSessions: {},
        onSelectSession: () => undefined,
        onRetrySession: () => undefined,
        onArchiveSession: () => undefined,
      })
    )
  );
}

describe("The Simple theme of the dashboard", () => {
  test("puts what waits for the reader first, then the failures, then what runs, the most recent first", () => {
    const bands = orderBands([
      session("run-old", "running", { statusSince: "2026-12-05T08:00:00.000Z" }),
      session("failed", "error", { statusSince: "2026-12-05T08:10:00.000Z" }),
      session("run-new", "running", { statusSince: "2026-12-05T08:50:00.000Z" }),
      session("waiting", "waiting_approval", { statusSince: "2026-12-05T08:20:00.000Z" }),
      session("done", "completed"),
    ]);
    expect(bands.map((band) => `${band.state}:${band.session.id}`)).toEqual([
      "waiting:waiting",
      "failed:failed",
      "running:run-new",
      "running:run-old",
    ]);
    expect(foldedSessions([session("idle", "idle"), session("done", "completed")]).map((item) => item.id)).toEqual([
      "idle",
      "done",
    ]);
  });

  test("reads again, while its page is open, the transcript of a session that works in its own agent, and only of that one", () => {
    expect(worksOutside(session("ext", "running", { origin: "discovered" }))).toBe(true);
    expect(worksOutside(session("ext", "waiting_approval", { origin: "discovered" }))).toBe(false);
    expect(worksOutside(session("ext", "completed", { origin: "discovered" }))).toBe(false);
    expect(worksOutside(session("own", "running"))).toBe(false);
  });

  test("says how long a state has lasted", () => {
    expect(formatElapsed(20_000, "fr", (key, vars) => tr("fr", key, vars))).toBe("20 s");
    expect(formatElapsed(4 * 60_000, "fr", (key, vars) => tr("fr", key, vars))).toBe("4 min");
    expect(formatElapsed(3 * 3_600_000, "en", (key, vars) => tr("en", key, vars))).toBe("3 h");
    expect(formatElapsed(2 * 86_400_000, "fr", (key, vars) => tr("fr", key, vars))).toBe("2 j");
  });

  test("counts that time from the date of the state, else from the last activity, and gives up without a date", () => {
    const now = Date.parse("2026-12-05T12:00:00.000Z");
    const dated = session("a", "running", {
      statusSince: "2026-12-05T11:57:00.000Z",
      lastActivityAt: "2026-12-05T09:00:00.000Z",
    });
    expect(elapsedText(dated, now, "fr", translate("fr"))).toBe("3 min");
    const undated = session("b", "running", {
      statusSince: null,
      lastActivityAt: "2026-12-05T11:00:00.000Z",
    });
    expect(elapsedText(undated, now, "fr", translate("fr"))).toBe("1 h");
    const dateless = session("c", "running", {
      statusSince: null,
      lastActivityAt: null,
      updatedAt: null,
      createdAt: null,
    });
    expect(elapsedText(dateless, now, "fr", translate("fr"))).toBe("-");
  });

  test("draws one row per session that needs the reader under three headings, and folds the others", () => {
    const html = renderBoard(
      [
        session("waiting", "waiting_approval", { title: "Refactor de la passe ZCode", statusSince: minutesAgo(4) }),
        session("failed", "error", { title: "Passe de tests", statusSince: minutesAgo(18), lastSummary: "Error: 2 tests échouent" }),
        session("running", "running", { title: "Sync des compétences", statusSince: minutesAgo(2), progressText: "lit le dossier skills" }),
        session("done", "completed", { title: "Test", lastSummary: "12 messages dans ta boîte" }),
        session("idle", "idle", { title: "BANANA" }),
      ],
      [
        {
          id: "ap-1",
          sessionId: "waiting",
          agentType: "claude",
          toolName: "computer_write",
          description: "écrit adapters/zcode.ts",
          payloadJson: "{}",
          status: "pending",
          createdAt: "2026-12-05T08:30:00.000Z",
          resolvedAt: null,
        },
      ]
    );
    // Three groups in the order of the reader's attention, each with its count. Each head and each
    // row carries the name the script of motion reads (elementMotion.ts).
    expect(html).toContain('<h2 class="board-head" data-move="head:waiting"><span>À valider</span><span>1</span></h2>');
    expect(html).toContain('<h2 class="board-head" data-move="head:failed"><span>En échec</span><span>1</span></h2>');
    expect(html).toContain('<h2 class="board-head" data-move="head:running"><span>En cours</span><span>1</span></h2>');
    expect((html.match(/<article class="srow" data-sid="/g) ?? []).length).toBe(3);
    expect(html).toContain("Attend ton accord : computer_write");
    expect(html).toContain("En échec : 2 tests échouent");
    expect(html).toContain("En cours : lit le dossier skills");
    // The tail of a row is its own element and names the project and the agent.
    expect(html).toMatch(/class="srow-tail"> · ThinnyTT · Claude<\/span>/);
    expect(html).toMatch(/\d+ min<\/b><span>depuis<\/span>/);
    expect(html).toMatch(/title="Dans cet état depuis \d+ min"/);
    expect(html).toContain("1 terminée · 1 inactive");
    // The whole row opens its session; the failure alone adds a retry.
    expect((html.match(/class="srow-hit"/g) ?? []).length).toBe(3);
    expect((html.match(/>Réessayer<\/button>/g) ?? []).length).toBe(1);
    // The finished and idle sessions wait under the line, folded: in the page, out of the tab order,
    // their action still written.
    expect(html).toContain('<div class="board-fold"');
    expect(html).toMatch(/class="board-fold-toggle" aria-expanded="false"/);
    expect(html).toMatch(/<div class="board-fold-body" inert="">/);
    expect(html).toContain("12 messages dans ta boîte");
    expect((html.match(/>Archiver<\/button>/g) ?? []).length).toBe(2);
  });

  test("names only the finished sessions in the folded line when there are no idle ones", () => {
    const html = renderBoard([session("done", "completed", { title: "Test", lastSummary: "Douze messages." })]);
    expect(html).toContain("1 terminée");
    expect(html).not.toContain("inactive");
  });

  test("names only the idle sessions in the folded line when there are no finished ones", () => {
    const html = renderBoard([session("idle", "idle", { title: "Veille" })]);
    expect(html).toContain("1 inactive");
    expect(html).not.toContain("terminée");
  });
});

function renderFiche(overrides: Partial<SessionRecord> = {}, extra: Partial<SessionFicheProps> = {}): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(SessionFiche, {
        session: session("s1", "completed", overrides),
        now: Date.now(),
        streamText: "",
        lang: "fr",
        onSelectSession: () => undefined,
        onRetrySession: () => undefined,
        onCloseSession: () => undefined,
        onArchiveSession: () => undefined,
        ...extra,
      })
    )
  );
}

describe("The fiche of a session in the Advanced theme", () => {
  test("tells the state once, with the summary, the duration of the last turn and the cost", () => {
    const html = renderFiche({
      title: "Test",
      lastSummary: "12 messages dans ta boîte, 3 à traiter aujourd'hui",
      lastTurnMs: 203_000,
      costUsd: 0.29,
    });
    expect(html.match(/>Terminé</g)?.length).toBe(1);
    expect(html).toContain("12 messages dans ta boîte");
    expect(html).toContain("tour 3 min 23");
    // The long forms stay in the hover titles of the two figures.
    expect(html).toContain('title="Dernier tour : 3 min 23"');
    expect(html).toContain('title="Coût : $0,29"');
    expect(html).toMatch(/title="Dans cet état depuis [^"]+"/);
    // The cost carries its unit, as the Context tab writes it.
    expect(html).toContain("$0,29");
    expect(html.match(/<article class="fiche" data-session-id="s1">/g)?.length).toBe(1);
  });

  test("leaves the two figures out when the session has none", () => {
    const html = renderFiche({ lastSummary: "Fait." });
    expect(html).not.toContain("Dernier tour");
    expect(html).not.toContain("Coût :");
    expect(html).not.toContain("fiche-fig");
    expect(formatCost(1.5, "en")).toBe("$1.50");
    expect(formatCost(null, "fr")).toBe("");
    // The same figure, the same unit: identical to what the Context tab formats.
    expect(formatCost(0.012345, "en")).toBe("$0.0123");
    expect(formatCost(0.012345, "en")).toBe(formatContextCost(0.012345, "en"));
    expect(formatCost(1.5, "fr")).toBe(formatContextCost(1.5, "fr"));
  });

  test("shows the number of messages only once the daemon sent them", () => {
    expect(renderFiche({}, { messageCount: 1 })).toContain(">1 message<");
    expect(renderFiche({}, { messageCount: 12 })).toContain(">12 messages<");
    expect(renderFiche({}, { messageCount: 0 })).toContain(">0 messages<");
  });

  test("says what a waiting session waits for, in place of the summary of the daemon", () => {
    const html = renderFiche(
      { status: "waiting_approval", lastSummary: "Récapitulatif" },
      { approvalTool: "computer_write" }
    );
    expect(html).toContain("Attend ton accord : computer_write");
    expect(html).not.toContain("Récapitulatif");
    // The state is still told, once, in the line of the title.
    expect(html.match(/>En attente</g)?.length).toBe(1);
  });

  test("keeps every action visible at rest, and adds the retry to a failure alone", () => {
    const running = renderFiche({ status: "running" });
    expect((running.match(/class="mini-btn"/g) ?? []).length).toBe(2);
    expect(running).toContain(">Fermer</button>");
    expect(running).toContain(">Archiver</button>");
    expect(running).not.toContain("Réessayer");
    const failed = renderFiche({ status: "error" });
    expect((failed.match(/class="mini-btn"/g) ?? []).length).toBe(3);
    expect(failed.match(/>Réessayer<\/button>/g)?.length).toBe(1);
    // A retry on its way says so and waits.
    expect(renderFiche({ status: "error" }, { retrying: true })).toContain(">Nouvelle tentative</button>");
  });

  test("tells the state by its dot and its word alone: no stripe, no bar, on the card", () => {
    const html = renderFiche({ status: "running" });
    expect(html).toContain('<i class="dot dot-running" aria-hidden="true"></i>');
    expect(html).toContain('>En cours</span>');
    expect(html).not.toContain("fiche-meter");
    expect((html.match(/<article class="fiche" data-session-id="s1"><div class="fiche-main">/g) ?? []).length).toBe(1);
  });
});

function renderDeck(sessions: UiSession[], groups: ProjectGroup[], showProjectHeads = true): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(FicheBoard, {
        sessions,
        projectGroups: groups,
        showProjectHeads,
        approvals: [],
        streamBySession: {},
        messagesBySession: {},
        lang: "fr",
        retryingSessions: {},
        onSelectSession: () => undefined,
        onRetrySession: () => undefined,
        onCloseSession: () => undefined,
        onArchiveSession: () => undefined,
      })
    )
  );
}

describe("The Advanced theme of the dashboard", () => {
  test("answers every session to one filter and counts them under each", () => {
    const sessions = [
      session("w", "waiting_approval"),
      session("f", "error"),
      session("r", "running"),
      session("d", "completed"),
      session("i", "idle"),
      session("a", "archived"),
    ];
    expect(sessions.map((item) => ficheFilterOf(item.status))).toEqual([
      "waiting",
      "failed",
      "running",
      "completed",
      "idle",
      "idle",
    ]);
    expect(countByFilter(sessions)).toEqual({ all: 6, waiting: 1, failed: 1, running: 1, completed: 1, idle: 2 });
    expect(countByFilter([])).toEqual({ all: 0, waiting: 0, failed: 0, running: 0, completed: 0, idle: 0 });
  });

  test("orders what needs the reader first, then what runs, what is finished, what is idle; the most recent first", () => {
    const ordered = orderFiches([
      session("idle-old", "idle", { lastActivityAt: minutesAgo(90) }),
      session("done", "completed", { lastActivityAt: minutesAgo(30) }),
      session("run-old", "running", { lastActivityAt: minutesAgo(60) }),
      session("failed", "error", { lastActivityAt: minutesAgo(70) }),
      session("run-new", "running", { lastActivityAt: minutesAgo(1) }),
      session("waiting", "waiting_approval", { lastActivityAt: minutesAgo(50) }),
      session("idle-new", "idle", { lastActivityAt: minutesAgo(5) }),
    ]);
    expect(ordered.map((item) => item.id)).toEqual([
      "waiting",
      "failed",
      "run-new",
      "run-old",
      "done",
      "idle-new",
      "idle-old",
    ]);
  });

  test("groups the fiches by project, in the order of the session list, and leaves out what the filter hides", () => {
    const groups = [
      group("ThinnyTT", [session("run", "running"), session("failed", "error")]),
      group("Autre", [session("done", "completed")]),
    ];
    const all = groupFiches(groups.flatMap((item) => item.openSessions), groups, "all", "fr");
    expect(all.map((item) => `${item.name}:${item.sessions.map((s) => s.id).join(",")}`)).toEqual([
      "ThinnyTT:failed,run",
      "Autre:done",
    ]);
    // Under a filter a project with nothing to show disappears.
    expect(groupFiches(groups[0].openSessions, groups, "failed", "fr").map((item) => item.name)).toEqual(["ThinnyTT"]);
    expect(groupFiches(groups[0].openSessions, groups, "completed", "fr")).toEqual([]);
    // Without any project the fiches come in one group, without a name.
    expect(groupFiches([session("x", "running")], [], "all", "fr").map((item) => item.name)).toEqual([""]);
  });

  test("draws six filters with their counts, then one fiche per session under its project", () => {
    const html = renderDeck(
      [session("s1", "running"), session("s2", "error"), session("s3", "completed")],
      [group("ThinnyTT", [session("s1", "running")]), group("Autre", [session("s2", "error"), session("s3", "completed")])]
    );
    expect(html).toContain('<div class="deck">');
    expect((html.match(/<button type="button" class="filter( is-on)?"/g) ?? []).length).toBe(6);
    // The first filter is on; each names its state and its count.
    expect(html).toContain('<button type="button" class="filter is-on" aria-pressed="true">Tout<em>3</em></button>');
    expect(html).toContain('<button type="button" class="filter" aria-pressed="false">À valider<em>0</em></button>');
    expect(html).toContain('<button type="button" class="filter" aria-pressed="false">En échec<em>1</em></button>');
    expect(html).toContain('<button type="button" class="filter" aria-pressed="false">Terminées<em>1</em></button>');
    expect(html).toContain('<h2 class="deck-group-head"><b title="ThinnyTT">ThinnyTT</b><span>1</span></h2>');
    expect(html).toContain('<h2 class="deck-group-head"><b title="Autre">Autre</b><span>2</span></h2>');
    expect((html.match(/<article class="fiche" data-session-id="s\d">/g) ?? []).length).toBe(3);
  });

  test("draws no project head when the header of the centre already names the project", () => {
    const groups = [group("ThinnyTT", [session("s1", "running")])];
    const html = renderDeck(groups[0].openSessions, groups, false);
    expect(html).not.toContain("deck-group-head");
    expect((html.match(/class="fiche"/g) ?? []).length).toBe(1);
  });

  test("says so, in the language of the interface, when nothing answers to the filters", () => {
    const english = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "en" },
        createElement(FicheBoard, {
          sessions: [],
          projectGroups: [group("ThinnyTT", [])],
          showProjectHeads: true,
          approvals: [],
          streamBySession: {},
          messagesBySession: {},
          lang: "en",
          retryingSessions: {},
          onSelectSession: () => undefined,
          onRetrySession: () => undefined,
          onCloseSession: () => undefined,
          onArchiveSession: () => undefined,
        })
      )
    );
    expect(english).toContain('<p class="deck-empty">No session in this state.</p>');
    expect(english).toContain('class="filter is-on" aria-pressed="true">All<em>0</em>');
    expect(english).not.toContain("deck-group-head");
    expect(renderDeck([], [group("ThinnyTT", [])])).toContain(
      '<p class="deck-empty">Aucune session dans cet état.</p>'
    );
  });
});

const shellProps = {
  streamBySession: {},
  slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
  messagesBySession: {},
  approvals: [],
  diffBySession: {},
  retryingSessions: {},
  sendingAssistant: false,
  lang: "fr",
  onSelectProject: () => undefined,
  onSelectSession: () => undefined,
  onRetrySession: () => undefined,
  onCloseSession: () => undefined,
  onArchiveSession: () => undefined,
  onReopenSession: () => undefined,
  onCancelSession: () => undefined,
  onResolveApproval: () => undefined,
  onOpenNewSession: () => undefined,
  onSelectSettings: () => undefined,
  onSubmitAssistant: () => undefined,
  onDiscoverSessions: () => undefined,
} satisfies Partial<ComponentProps<typeof ConsoleShell>>;

function renderShell(dashboardTheme: "simple" | "advanced"): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(ConsoleShell, {
        ...shellProps,
        projectGroups: [],
        sessions: [session("s1", "running")],
        selectedProjectKey: null,
        selectedSessionId: null,
        dashboardTheme,
      })
    )
  );
}

describe("The switch between the two themes", () => {
  test("shows the Simple list by default and the fiches on the other theme", () => {
    const simple = renderShell("simple");
    expect(simple).toContain('class="board"');
    expect(simple).not.toContain('class="deck"');
    const advanced = renderShell("advanced");
    expect(advanced).toContain('class="deck"');
    expect(advanced).not.toContain('class="board"');
    expect(advanced).toContain('class="fiche"');
    // Without any project the fiches come in one group, without a head.
    expect(advanced).not.toContain("deck-group-head");
    // The switch is on the header, both names shown.
    expect(simple).toContain(">Simple</button>");
    expect(simple).toContain(">Avancé</button>");
    expect(simple).toContain("Disposition du tableau de bord");
  });

  test("counts the open sessions alone under the title: the states are counted under the header", () => {
    const html = renderShell("simple");
    expect(html).toMatch(/<h1>Sessions ouvertes<\/h1><p>1 session<\/p>/);
    expect(html).not.toContain("1 en cours");
  });

  test("names the two header buttons in full: on a narrow centre they show their icon only", () => {
    const html = renderShell("simple");
    const newButton = html.match(/<button[^>]*btn-go btn-sm[^>]*>(.*?)<\/button>/);
    expect(newButton).not.toBeNull();
    expect(newButton![1]).toMatch(/class="head-btn-icon"/);
    expect(newButton![1]).toMatch(/class="head-btn-label">Nouvelle session<\/span>/);
    const syncButton = html.match(/<button[^>]*class="btn btn-sm"[^>]*>(.*?)<\/button>/);
    expect(syncButton).not.toBeNull();
    expect(syncButton![1]).toMatch(/class="head-btn-icon"/);
    expect(syncButton![1]).toMatch(/class="head-btn-label">Synchroniser<\/span>/);
    // The full name stays reachable without the label: accessible name and hover title.
    expect(html).toMatch(/aria-label="Nouvelle session"/);
    expect(html).toMatch(/title="Nouvelle session"/);
    expect(html).toMatch(/aria-label="Synchroniser"/);
    expect(html).toMatch(/title="Synchroniser"/);
  });

  test("never fades the first view: the centre is marked fresh only after a change of view", () => {
    expect(renderShell("simple")).toMatch(/<section class="console-centre" aria-label="/);
    expect(renderShell("advanced")).not.toContain("is-fresh");
    expect(renderOpenSession("fr")).toMatch(/<section class="console-centre is-page">/);
  });

  test("makes the logo of the rail the way back to the dashboard, and says when it is the view shown", () => {
    // A view of the rail replaces the centre, and the way back from a session returns to that
    // view: without the logo, the dashboard could not be reached again.
    expect(renderShell("simple")).toContain(
      '<button type="button" class="rail-logo" title="Tableau de bord" aria-label="Tableau de bord" aria-pressed="true">TT</button>'
    );
    expect(renderOpenSession("fr")).toContain('class="rail-logo" title="Tableau de bord" aria-label="Tableau de bord" aria-pressed="false"');
    expect(
      renderOpenSession("fr", {
        centreContent: createElement("p", null, "Les tâches planifiées"),
        centreTitle: "Tâches planifiées",
      })
    ).toContain('aria-label="Tableau de bord" aria-pressed="false"');
  });
});

function pendingApproval(id: string): ApprovalRequest {
  return {
    id,
    sessionId: "s1",
    agentType: "claude",
    toolName: "Bash",
    description: "run tests",
    payloadJson: "{}",
    status: "pending",
    createdAt: "2026-12-05T08:30:00.000Z",
    resolvedAt: null,
  };
}

function renderBand(lang: "fr" | "en", slime: SlimeStatePayload): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(AssistantBand, {
        slimeState: slime,
        language: lang,
        sending: false,
        onSubmit: () => undefined,
      })
    )
  );
}

describe("The status line of the assistant band", () => {
  test("says the pending approvals in the language of the interface", () => {
    const slime = buildSlimeState({
      voiceState: "idle",
      sessions: [],
      approvals: [pendingApproval("ap-1"), pendingApproval("ap-2")],
    });
    expect(slime.status).toEqual({ kind: "approvals", count: 2 });
    expect(renderBand("fr", slime)).toContain("2 accords à donner");
    expect(renderBand("en", slime)).toContain("2 approvals waiting");
  });
});

function renderShellWithGroups(groups: ProjectGroup[]): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(ConsoleShell, {
        ...shellProps,
        projectGroups: groups,
        sessions: groups.flatMap((group) => group.openSessions),
        selectedProjectKey: null,
        selectedSessionId: null,
        dashboardTheme: "simple",
      })
    )
  );
}

describe("The head and the rows of the session list", () => {
  test("carries the whole title of each row on hover", () => {
    const html = renderShellWithGroups([
      group("ThinnyTT", [
        session("s1", "running", { title: "Passe de polish du tableau de bord" }),
        session("s2", "completed", { title: "   " }),
      ]),
    ]);
    expect(html).toMatch(/title="Passe de polish du tableau de bord"/);
    // An untitled row shows the fallback, and its hover title says the same words.
    expect(html).toMatch(/title="Session sans titre"/);
  });

  test("keeps the whole name of the list as its label, and shows its first word alone in the head", () => {
    const html = renderShell("simple");
    expect(html).toMatch(/aria-label="Sessions par projet"/);
    // Beside the count and the add button, the rest of the name never fit whole in the list.
    expect(html).toContain('<div class="session-list-head"><b>Sessions</b>');
  });
});

function renderOpenSession(
  lang: "fr" | "en",
  extra: Partial<ComponentProps<typeof ConsoleShell>> = {}
): string {
  const open = session("s1", "completed");
  const groups = [group("ThinnyTT", [open])];
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(ConsoleShell, {
        ...shellProps,
        lang,
        projectGroups: groups,
        sessions: [open],
        selectedProjectKey: null,
        selectedSessionId: "s1",
        onBackFromSession: () => undefined,
        dashboardTheme: "simple",
        ...extra,
      })
    )
  );
}

describe("The page of an open session in the centre", () => {
  test("replaces the dashboard and its header, with the way back in the language of the interface", () => {
    const french = renderOpenSession("fr");
    expect(french).toMatch(/<section class="console-centre is-page">/);
    expect(french).toMatch(/<section class="session-page"/);
    // No dashboard behind the page: neither its header nor the switch of its themes.
    expect(french).not.toContain("console-centre-head");
    expect(french).not.toContain(">Simple</button>");
    expect(french).toContain(">Retour</button>");
    // The list keeps marking the open session.
    expect(french).toMatch(/session-row is-sel/);
    expect(renderOpenSession("en")).toContain(">Back</button>");
  });

  test("leaves the centre to a view of the rail, even with a selected session", () => {
    const html = renderOpenSession("fr", {
      centreContent: createElement("p", null, "Les tâches planifiées"),
      centreTitle: "Tâches planifiées",
    });
    expect(html).not.toContain("is-page");
    expect(html).toContain("console-centre-head");
    expect(html).toContain("Les tâches planifiées");
  });

  test("shows the dashboard again when no session is open", () => {
    const html = renderOpenSession("fr", { selectedSessionId: null });
    expect(html).not.toContain("is-page");
    expect(html).toContain('class="board"');
  });
});
