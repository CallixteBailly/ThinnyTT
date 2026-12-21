import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  type JournalEntry,
  type ProjectJournal,
  type ProjectRecord,
  type SessionStatus,
} from "@thinnytt/shared";
import type { UiSession } from "../src/api";
import { ProjectView } from "../src/components/ProjectView";
import { ProjectJournal as JournalLists, journalDetail, journalTitle } from "../src/components/ProjectJournal";
import { SimpleProjects } from "../src/components/SimpleProjects";
import { AgentsPane } from "../src/components/settings/AgentsPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, tr, type TKey } from "../src/i18n";
import { createThrottle } from "../src/journalRefresh";
import type { ProjectGroup } from "../src/projectUtils";

const t = (key: TKey, vars?: Record<string, string | number>) => tr("fr", key, vars);
const AT = "2026-12-15T10:00:00.000Z";

const THINNY: ProjectRecord = {
  id: "p-thinny",
  name: "ThinnyTT",
  path: "/Users/nom/Projets/thinny",
  defaultAgent: "claude",
  gitBranch: "main",
  createdAt: AT,
  updatedAt: AT,
};

const ATELIER: ProjectRecord = {
  ...THINNY,
  id: "p-atelier",
  name: "Atelier",
  path: "/Users/nom/Projets/atelier",
  gitBranch: null,
};

function entry(id: string, overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id,
    kind: "session",
    section: "done",
    state: "done",
    title: id,
    detail: null,
    at: AT,
    agentType: "zcode",
    sessionId: null,
    nextAt: null,
    ...overrides,
  };
}

/** A project of every kind: a session at work, one waiting, a scheduled task, and what git says. */
const JOURNAL: ProjectJournal = {
  projectId: "p-thinny",
  generatedAt: AT,
  running: [
    entry("s-run", {
      section: "running",
      state: "running",
      title: "Passe de tests du module voix",
      detail: "Les tests tournent.",
      sessionId: "s-run",
    }),
    entry("g-changes", {
      kind: "git",
      state: "running",
      title: "",
      at: "",
      agentType: null,
      git: { type: "changes", modified: 61, added: 53, deleted: 3, branch: "feat/journal" },
    }),
  ],
  waiting: [
    entry("s-wait", {
      section: "waiting",
      state: "waiting",
      title: "Refonte de la page rapport",
      detail: "Un accord est attendu pour écrire le fichier.",
      sessionId: "s-wait",
      agentType: "claude",
    }),
    entry("t-next", {
      kind: "schedule",
      state: "next",
      title: "Revue du matin",
      agentType: null,
      nextAt: "2026-12-16T07:00:00.000Z",
    }),
    entry("t-failed", {
      kind: "schedule",
      state: "failed",
      title: "Rapport hebdo",
      detail: "Error: provider down",
      agentType: null,
    }),
    entry("g-ahead", {
      kind: "git",
      state: "next",
      title: "",
      at: "",
      agentType: null,
      git: { type: "ahead", count: 3 },
    }),
  ],
  done: [
    entry("s-done", {
      title: "Journal du projet",
      detail: "Les trois listes sont en place.",
      sessionId: "s-done",
      notes: ["The project tests with Bun.", "The owner wants short recaps."],
    }),
    entry("c-1", {
      kind: "git",
      title: "feat: journal of a project",
      detail: "Callixte Bailly",
      agentType: null,
      git: { type: "commit", hash: "abc1234", subject: "feat: journal of a project", author: "Callixte Bailly" },
    }),
  ],
  moreDone: 12,
  memoryNotes: 2,
  git: true,
};

function renderJournal(lang: "fr" | "en", journal: ProjectJournal = JOURNAL, withAll = true): string {
  const el: ReactElement = createElement(JournalLists, {
    journal,
    onSelectSession: () => undefined,
    ...(withAll ? { onShowAllSessions: () => undefined } : {}),
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang }, el)).replaceAll("&#x27;", "'");
}

describe("The journal of a project", () => {
  test("shows three lists in order, each with its count, and one plain line per thing", () => {
    const html = renderJournal("fr");
    const running = html.indexOf(">En cours<span class=\"journal-count\">2</span>");
    const waiting = html.indexOf(">En attente<span class=\"journal-count\">4</span>");
    const done = html.indexOf(">Fait<span class=\"journal-count\">2</span>");
    expect(running).toBeGreaterThan(-1);
    expect(waiting).toBeGreaterThan(running);
    expect(done).toBeGreaterThan(waiting);

    // A session says its state by its mark, then what it is, then what it says.
    expect(html).toContain('<i class="dot dot-running" aria-hidden="true"></i>');
    expect(html).toContain("Passe de tests du module voix");
    expect(html).toContain("Session ZCode");
    expect(html).toContain("Les tests tournent.");
    expect(html).toContain("dot-waiting");
    expect(html).toContain("Attend ton accord · Session Claude");
    expect(html).toContain("Un accord est attendu pour écrire le fichier.");

    // A scheduled task says what it waits for, and when it comes.
    expect(html).toContain("Planifiée · Tâche planifiée · Prochaine : ");
    // The word of a failure wears the colour of its red dot, and the head the daemon writes is said in French.
    expect(html).toContain('<span class="t-error">En échec</span> · Tâche planifiée');
    expect(html).toContain("Erreur : provider down");

    // Git says its own, in the words of the page.
    expect(html).toContain("Modifications non enregistrées");
    expect(html).toContain("Changements git : modifiés 61, ajoutés 53, supprimés 3 sur la branche feat/journal");
    // The folder says "Git", a commit says "Commit".
    expect(html).toContain(">Git</div>");
    expect(html).toContain("Planifiée · Git");
    expect(html).toContain("Commits à pousser : 3");
    expect(html).toContain("feat: journal of a project");
    expect(html).toContain(">Commit</div>");
    expect(html).toContain("Callixte Bailly");

    // Only a session has a page to open: three lines here.
    expect((html.match(/>Ouvrir<\/button>/g) ?? []).length).toBe(3);
  });

  test("keeps the notes a session left under its line, and counts what the page leaves out", () => {
    const html = renderJournal("fr");
    expect(html).toContain('<ul class="jrow-notes"><li>The project tests with Bun.</li><li>The owner wants short recaps.</li></ul>');
    expect(html).toContain("+ 12 autres");
    // The whole span of the foot, so the old "(s)" form would fail here.
    expect(html).toContain("<span>Mémoire du projet : 2 notes</span>");
    // One note in memory is said in the singular.
    expect(renderJournal("fr", { ...JOURNAL, memoryNotes: 1 })).toContain("<span>Mémoire du projet : 1 note</span>");
    expect(html).toContain(">Tableau des sessions</button>");
    // Without a way to every session, the foot says what it knows and offers nothing.
    const bare = renderJournal("fr", JOURNAL, false);
    expect(bare).not.toContain(">Tableau des sessions</button>");
    expect(bare).toContain("+ 12 autres");
  });

  test("says the same in English, with the colon of that language", () => {
    const html = renderJournal("en");
    expect(html).toContain(">In progress<span class=\"journal-count\">2</span>");
    expect(html).toContain(">Waiting<span class=\"journal-count\">4</span>");
    expect(html).toContain(">Done<span class=\"journal-count\">2</span>");
    expect(html).toContain("Waits for your agreement · Session Claude");
    expect(html).toContain("Planned · Scheduled task · Next: ");
    expect(html).toContain('<span class="t-error">Failed</span> · Scheduled task');
    expect(html).toContain("Uncommitted changes");
    expect(html).toContain("Git changes: changed 61, added 53, deleted 3 on branch feat/journal");
    expect(html).toContain("Commits to push: 3");
    expect(html).toContain("Project memory: 2 notes");
    expect(html).toContain("+ 12 more");
    expect(html).not.toContain("Prochaine");
  });

  test("says a list is empty, and a whole project too", () => {
    const partly = renderJournal("fr", { ...JOURNAL, waiting: [] });
    expect(partly).toContain('>En attente<span class="journal-count">0</span>');
    expect((partly.match(/<p class="journal-empty">Rien pour le moment\.<\/p>/g) ?? []).length).toBe(1);

    const nothing = renderJournal(
      "fr",
      { ...JOURNAL, running: [], waiting: [], done: [], moreDone: 0, memoryNotes: 0 },
      false,
    );
    expect(nothing).toContain("Rien pour le moment. Ce qui se fait dans ce projet apparaîtra ici.");
    expect(nothing).not.toContain("<section");
    expect(nothing).not.toContain("journal-foot");
    // In the Expert the way to the sessions stays, even with nothing to read.
    expect(renderJournal("fr", { ...JOURNAL, running: [], waiting: [], done: [], moreDone: 0, memoryNotes: 0 })).toContain(
      ">Tableau des sessions</button>",
    );
  });

  test("reads the title and the line under it from what the daemon sent", () => {
    expect(journalTitle(entry("a", { title: "Titre" }), t)).toBe("Titre");
    // A line without a title says what it is.
    expect(journalTitle(entry("a", { title: "" }), t)).toBe("Session");
    expect(journalTitle(entry("a", { kind: "schedule", title: "" }), t)).toBe("Tâche planifiée");
    // The colon comes with the words of the page.
    expect(journalTitle(entry("a", { title: "", git: { type: "ahead", count: 3 } }), t, " : ")).toBe(
      "Commits à pousser : 3",
    );
    expect(journalDetail(entry("a", { detail: "Une réponse." }), t)).toBe("Une réponse.");
    expect(journalDetail(entry("a"), t)).toBeNull();
    // A working tree without a branch says its label then its counts, behind the colon of the page.
    expect(
      journalDetail(entry("a", { git: { type: "changes", modified: 1, added: 0, deleted: 2, branch: null } }), t, " : "),
    ).toBe("Changements git : modifiés 1, ajoutés 0, supprimés 2");
  });
});

function session(id: string, projectId: string | null, status: SessionStatus): UiSession {
  return {
    id,
    projectId,
    projectName: projectId === "p-thinny" ? "ThinnyTT" : "Atelier",
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp/demo",
    worktreePath: null,
    title: id,
    status,
    origin: "managed",
    lastSummary: "",
    missionId: null,
    closedAt: null,
    archivedAt: null,
    createdAt: AT,
    updatedAt: AT,
    lastActivityAt: AT,
    statusSince: AT,
  };
}

const SESSIONS: UiSession[] = [
  session("s-run", "p-thinny", "running"),
  session("s-wait", "p-thinny", "waiting_approval"),
];

type ProjectsProps = Parameters<typeof SimpleProjects>[0];

function renderProjects(lang: "fr" | "en", overrides: Partial<ProjectsProps> = {}): string {
  const props: ProjectsProps = {
    lang,
    projects: [THINNY, ATELIER],
    sessions: SESSIONS,
    openProjectId: null,
    refreshKey: 0,
    journal: null,
    error: null,
    onOpenProject: () => undefined,
    onBack: () => undefined,
    onSelectSession: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(LangProvider, { lang }, createElement(SimpleProjects, props))).replaceAll(
    "&#x27;",
    "'",
  );
}

describe("The projects of the Simple", () => {
  test("list the projects with their folder and what is at work in them", () => {
    const html = renderProjects("fr");
    expect(html).toContain("<h1>Projets</h1>");
    expect(html).toContain("Ce qui a été fait, ce qui est en cours et ce qui attend, projet par projet.");
    expect(html).toContain("<b>ThinnyTT</b>");
    expect(html).toContain("<b>Atelier</b>");
    expect(html).toContain("/Users/nom/Projets/thinny");
    expect(html).toContain("1 en cours");
    expect(html).toContain("1 en attente");
    // A project where nothing runs says so.
    expect(html).toContain("Rien en cours");
    expect((html.match(/>Ouvrir le journal<\/button>/g) ?? []).length).toBe(2);
  });

  test("open a project on its journal, with the way back to the list", () => {
    const html = renderProjects("fr", { openProjectId: "p-thinny", journal: JOURNAL });
    expect(html).toContain("<h1>ThinnyTT</h1>");
    expect(html.replace(/<h1>ThinnyTT<\/h1>/, "")).not.toContain("<h1>");
    expect(html).toContain('<span>Projets</span></button>');
    expect(html).toContain("Passe de tests du module voix");
    expect(html).not.toContain(">Ouvrir le journal</button>");
  });

  test("say when the journal could not be read, and when there is no project", () => {
    const failed = renderProjects("fr", { openProjectId: "p-thinny", error: "offline" });
    expect(failed).toContain("Le journal n'a pas pu être lu.");
    expect(failed).toContain(">offline</span>");

    const none = renderProjects("fr", { projects: [] });
    expect(none).toContain("Aucun projet pour le moment. Ajoute un dossier avec le bouton Ajouter un projet.");
    expect(none).not.toContain("nod-item-card");

    const english = renderProjects("en");
    expect(english).toContain("<h1>Projects</h1>");
    expect(english).toContain("Nothing running");
  });
});

function group(project: ProjectRecord | null): ProjectGroup {
  return {
    key: project?.id ?? "__no_project__",
    project,
    name: project?.name ?? "Aucun projet",
    path: project?.path ?? null,
    gitBranch: project?.gitBranch ?? null,
    openSessions: [],
    allSessions: [],
    runningCount: 0,
    errorCount: 0,
    latestOpenActivityMs: 0,
  };
}

function renderView(project: ProjectRecord | null): string {
  const el: ReactElement = createElement(ProjectView, {
    group: group(project),
    refreshKey: 0,
    streamBySession: {},
    retryingSessions: {},
    onSelectSession: () => undefined,
    onNewSession: () => undefined,
    onRetrySession: async () => undefined,
    onCloseSession: async () => undefined,
    onArchiveSession: async () => undefined,
    onReopenSession: async () => undefined,
    onDeleteProject: () => undefined,
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, el)).replaceAll("&#x27;", "'");
}

describe("A project open in the Expert", () => {
  test("opens on its journal: the tab is on, and the sessions are a tab away", () => {
    // Rendered without a browser: the daemon is never asked, so what shows is the head alone.
    const html = renderView(THINNY);
    expect(html).toContain("/Users/nom/Projets/thinny");
    expect(html).toContain("Branche : main");
    expect(html).toContain('aria-pressed="true">Journal</button>');
    expect(html).toContain('aria-pressed="false">Tableau des sessions</button>');
    expect(html).toContain(">Nouvelle session dans ce projet</button>");
    expect(html).toContain(">Supprimer le projet</button>");
  });

  test("keeps the table of the sessions alone for a group without a registered project", () => {
    const html = renderView(null);
    expect(html).not.toContain(">Journal</button>");
    expect(html).not.toContain(">Tableau des sessions</button>");
    expect(html).toContain("Aucune session dans ce projet");
  });
});

const bag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
};

function renderAgents(settings: SettingsBag["settings"] = bag.settings): string {
  const el: ReactElement = createElement(AgentsPane);
  return renderToStaticMarkup(
    createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: { ...bag, settings } }, el)),
  ).replaceAll("&#x27;", "'");
}

describe("The line of the compaction of a context", () => {
  test("is half of the window by default, and says who follows it", () => {
    const html = renderAgents();
    expect(html).toContain("Contexte des sessions");
    expect(html).toContain("Compactage automatique");
    expect(html).toMatch(/id="set-auto-compact"[^>]*>.*?<span class="cselect-label">50 %<\/span>/);
    expect(html).toContain("Claude Code et ZCode suivent cette ligne ; Hermes garde la sienne.");
  });

  test("shows the line kept in the settings, even when it is not one offered", () => {
    const html = renderAgents({ ...DEFAULT_SETTINGS, autoCompactPercent: 45 });
    expect(html).toContain('<span class="cselect-label">45 %</span>');
    const off = renderAgents({ ...DEFAULT_SETTINGS, autoCompactPercent: 0 });
    expect(off).toContain('<span class="cselect-label">Désactivé</span>');
  });
});

describe("The line of the silence that ends a turn", () => {
  test("is 15 minutes by default, and says that a turn which keeps writing is never cut", () => {
    const html = renderAgents();
    expect(html).toContain("Silence avant l'annulation d'un tour");
    expect(html).toMatch(/id="set-turn-idle"[^>]*>.*?<span class="cselect-label">15 minutes<\/span>/);
    expect(html).toContain("Un tour qui continue s'exécute aussi longtemps que son ordre le demande");
  });

  test("shows the line kept in the settings, even when it is not one offered, and never", () => {
    expect(renderAgents({ ...DEFAULT_SETTINGS, turnIdleTimeoutMinutes: 45 })).toContain(
      '<span class="cselect-label">45 minutes</span>',
    );
    expect(renderAgents({ ...DEFAULT_SETTINGS, turnIdleTimeoutMinutes: 0 })).toContain(
      '<span class="cselect-label">Jamais</span>',
    );
  });
});

describe("The reading of an open journal", () => {
  test("runs at once, then at most once per span, and once more for what came too soon", async () => {
    let fired = 0;
    const ask = createThrottle(60, () => {
      fired += 1;
    });
    ask();
    ask();
    ask();
    expect(fired).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fired).toBe(2);
    // Nothing else came: nothing else runs.
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(fired).toBe(2);
  });
});

describe("the head of the journal", () => {
  const journal = {
    projectId: "p",
    generatedAt: "2026-12-16T10:00:00.000Z",
    running: [],
    waiting: [],
    done: [],
    moreDone: 0,
    memoryNotes: 0,
    git: false,
    actions: { todo: 2, doing: 1, review: 1, done: 4 },
  };
  const draw = (data: typeof journal, handlers: { onOpenActions?: () => void }) =>
    renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(JournalLists, { journal: data, onSelectSession: () => undefined, ...handlers })),
    );

  test("counts the actions and opens the board on a click", () => {
    const html = draw(journal, { onOpenActions: () => undefined });
    expect(html).toContain("Actions : 2 à faire, 1 en cours, 1 en revue");
    expect(html).toContain("Ouvrir le tableau");
  });

  test("says nothing of the actions without their counts, nor without where to open them", () => {
    const { actions, ...plain } = journal;
    expect(draw(plain, { onOpenActions: () => undefined })).not.toContain("Ouvrir le tableau");
    expect(draw(journal, {})).not.toContain("Ouvrir le tableau");
  });

  test("says nothing of the actions while none is open: an empty board is reached by its tab", () => {
    expect(draw({ ...journal, actions: { todo: 0, doing: 0, review: 0, done: 0 } }, { onOpenActions: () => undefined })).not.toContain("Ouvrir le tableau");
    expect(draw({ ...journal, actions: { todo: 0, doing: 0, review: 0, done: 4 } }, { onOpenActions: () => undefined })).not.toContain("Actions :");
    expect(draw({ ...journal, actions: { todo: 0, doing: 1, review: 0, done: 0 } }, { onOpenActions: () => undefined })).toContain("Actions : 0 à faire, 1 en cours, 0 en revue");
  });
});
