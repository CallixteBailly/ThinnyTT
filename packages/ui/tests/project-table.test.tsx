import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectRecord, SessionRecord, SessionStatus } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { ProjectTable } from "../src/components/ProjectTable";
import type { UiSession } from "../src/api";
import type { ProjectGroup } from "../src/projectUtils";

const PROJECT: ProjectRecord = {
  id: "p-thinny",
  name: "ThinnyTT",
  path: "/Users/nom/Projets/thinny",
  defaultAgent: "claude",
  gitBranch: "main",
  createdAt: "2026-12-05T08:00:00.000Z",
  updatedAt: "2026-12-05T08:00:00.000Z",
};

function session(id: string, status: SessionStatus, overrides: Partial<SessionRecord> = {}): UiSession {
  return {
    id,
    projectId: "p-thinny",
    projectName: "ThinnyTT",
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp/thinny",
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

function group(sessions: UiSession[], overrides: Partial<ProjectGroup> = {}): ProjectGroup {
  return {
    key: "p-thinny",
    project: PROJECT,
    name: "ThinnyTT",
    path: "/Users/nom/Projets/thinny",
    gitBranch: "main",
    openSessions: sessions.filter((s) => s.closedAt === null && s.archivedAt === null),
    allSessions: sessions,
    runningCount: sessions.filter((s) => s.status === "running").length,
    errorCount: sessions.filter((s) => s.status === "error").length,
    latestOpenActivityMs: 0,
    ...overrides,
  };
}

function renderTable(
  sessions: UiSession[],
  groupOverrides: Partial<ProjectGroup> = {},
  lang: "fr" | "en" = "fr"
): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(ProjectTable, {
        group: group(sessions, groupOverrides),
        streamBySession: {},
        retryingSessions: {},
        onSelectSession: () => undefined,
        onNewSession: () => undefined,
        onRetrySession: () => undefined,
        onCloseSession: () => undefined,
        onArchiveSession: () => undefined,
        onReopenSession: () => undefined,
        onDeleteProject: () => undefined,
      })
    )
  );
}

describe("The table of the project view", () => {
  test("shows five headers: the summary moved under the title, activity got its own short label", () => {
    const html = renderTable([session("s1", "completed", { title: "Passe de tests" })]);
    expect(html).toContain(">Titre</th>");
    expect(html).toContain(">Agent</th>");
    expect(html).toContain(">Statut</th>");
    expect(html).toContain(">Activité</th>");
    expect(html).toContain(">Actions</th>");
    expect(html).not.toContain("Résumé / avancement");
    expect(html).not.toContain("Dernière activité");
    // Fixed widths on the narrow columns; the title column takes the rest. The activity
    // column holds "il y a 17 min", the agent column "Hermes", the actions column
    // "Ouvrir", "Fermer" and "Archiver" on one line.
    expect((html.match(/<col /g) ?? []).length).toBe(4);
    expect(html).toContain('width:72px');
    expect(html).toContain('width:88px');
    expect(html).toContain('width:104px');
    expect(html).toContain('width:208px');
  });

  test("keeps the path and the branch in the head line, and no second title: the centre header already carries both", () => {
    const html = renderTable([session("s1", "completed")]);
    expect(html).not.toContain("<h2");
    expect(html).toContain("/Users/nom/Projets/thinny");
    expect(html).toContain("Branche : main");
    // The colon follows the typography of each language.
    const english = renderTable([session("s1", "completed")], {}, "en");
    expect(english).toContain("Branch: main");
    expect(english).not.toContain("Branch : main");
    // The counts live in the header of the centre only.
    expect(html).not.toContain("au total");
    // The two head buttons stay, secondary: the header of the centre carries the primary one.
    expect(html).toContain(
      '<button type="button" class="btn btn-sm">Nouvelle session dans ce projet</button>'
    );
    expect(html).toContain('<button type="button" class="btn btn-danger btn-sm">Supprimer le projet</button>');
  });

  test("puts the summary on one faint line under the title, and the whole text on hover", () => {
    const html = renderTable([
      session("s1", "completed", { title: "Passe de tests du module voix", lastSummary: "12 tests passent, 2 sautés" }),
    ]);
    const titleCell = html.match(/<td><div class="clip"[^>]*>Passe de tests du module voix<\/div><div class="clip[^"]*"[^>]*>([^<]*)<\/div>/);
    expect(titleCell).not.toBeNull();
    expect(titleCell![1]).toBe("12 tests passent, 2 sautés");
    expect(html).toContain('title="12 tests passent, 2 sautés"');
    // A session without a summary shows a dash, not an empty line.
    const dashCell = renderTable([session("s2", "idle", { title: "Veille" })]).match(/<div class="clip[^"]*"[^>]*>-<\/div>/);
    expect(dashCell).not.toBeNull();
  });

  test("keeps the folder of a session without a project on its own line under the summary", () => {
    const html = renderTable([session("s1", "completed", { projectId: null, projectName: "Aucun projet", cwd: "/tmp/hors-projet" })], {
      key: "__no_project__",
      path: null,
      name: "Aucun projet",
    });
    expect(html).toContain("/tmp/hors-projet");
  });

  test("shows three buttons for an open session and four for one in error, all visible at rest", () => {
    const open = renderTable([session("s1", "running", { title: "En cours" })]);
    expect(open).toContain(">Ouvrir</button>");
    expect(open).toContain(">Fermer</button>");
    expect(open).toContain(">Archiver</button>");
    expect(open).not.toContain(">Réessayer</button>");
    expect(open).not.toContain(">Rouvrir</button>");

    // The failed session left the Slime: the table offers to reopen it after the retry.
    const failed = renderTable([session("s2", "error", { title: "En échec", closedAt: "2026-12-05T09:05:00.000Z" })]);
    expect(failed).toContain(">Ouvrir</button>");
    expect(failed).toContain(">Réessayer</button>");
    expect(failed).toContain(">Réouvrir</button>");
    expect(failed).toContain(">Archiver</button>");
    expect((failed.match(/class="mini-btn"/g) ?? []).length).toBe(4);
  });
});
