import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LangProvider } from "../src/i18n";
import { ProjectTabBar } from "../src/components/report/ProjectTabBar";
import { PENDING_TABS, ProjectTabBody } from "../src/components/report/ProjectTabBody";
import { PROJECT_TABS, tabForProject } from "../src/projectTabs";

const PROJECT = {
  id: "p-thinny",
  name: "ThinnyTT",
  path: "/Users/nom/Projets/thinny",
  defaultAgent: "claude",
  gitBranch: "main",
  createdAt: "2026-01-01T10:00:00.000Z",
  updatedAt: "2026-01-02T10:00:00.000Z",
};

const AGENTS = [
  { agentType: "claude", installed: true, binaryPath: "/usr/local/bin/claude", acpAvailable: false, version: "1.0" },
];

function renderTab(tab: string): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(ProjectTabBody, {
        tab,
        project: PROJECT,
        refreshKey: 0,
        journal: null,
        journalError: null,
        onSelectSession: () => undefined,
        agents: AGENTS,
        agentModels: { claude: "sonnet", zcode: "", hermes: "", acp: "" },
      }),
    ),
  ).replaceAll("&#x27;", "'");
}

describe("the tabs of a project", () => {
  test("are six in the Expert, five in the Simple", () => {
    expect(PROJECT_TABS).toEqual(["journal", "report", "actions", "team", "context", "sessions"]);
    const expert = renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, createElement(ProjectTabBar, { tab: "journal", onChange: () => undefined })));
    expect(expert.match(/class="seg-btn/g)?.length).toBe(6);
    // The table is named apart from the section Sessions of the tab Actions, which both modes have.
    expect(expert).toContain(">Tableau des sessions</button>");
    expect(expert).not.toContain(">Sessions</button>");
    const simple = renderToStaticMarkup(createElement(LangProvider, { lang: "en" }, createElement(ProjectTabBar, { tab: "report", onChange: () => undefined, showSessions: false })));
    expect(simple.match(/class="seg-btn/g)?.length).toBe(5);
    expect(simple).toContain("Report");
  });

  test("come back to the journal when the project changed under them", () => {
    expect(tabForProject({ id: "a", tab: "report" }, "a")).toBe("report");
    expect(tabForProject({ id: "a", tab: "report" }, "b")).toBe("journal");
  });

  test("every tab is filled once the four plans are in", () => {
    expect(PENDING_TABS).toEqual([]);
  });

  test("shows the sections of the team in the tab Compétences et agents, and what a project is in the tab Contexte", () => {
    const team = renderTab("team");
    // Three sections under three tabs: the skills open first, and the tab never says its name again.
    expect(team.match(/<button[^>]*class="ptab/g)?.length).toBe(3);
    expect(team).toContain(">Compétences</button>");
    expect(team).toContain(">Agents</button>");
    expect(team).toContain(">Outils du dossier</button>");
    // The three tabs stand in order: the skills, the agents, then the tools of the folder.
    expect(team.indexOf(">Compétences</button>")).toBeLessThan(team.indexOf(">Agents</button>"));
    expect(team.indexOf(">Agents</button>")).toBeLessThan(team.indexOf(">Outils du dossier</button>"));
    expect(team).toContain("Compétences du dossier");
    expect(team).not.toContain("Compétences et agents");
    expect(team).not.toContain("Agents de code");
    // The tab Contexte opens on what the project does, before how to work in it: its four other
    // sections named under their tabs. One string without apostrophe per section: the static render escapes them.
    const context = renderTab("context");
    expect(context).toContain("Logique métier du projet");
    expect(context.match(/<button[^>]*class="ptab/g)?.length).toBe(5);
    expect(context).toMatch(/class="ptab is-on"[^>]*>Logique métier<\/button>/);
    expect(context).toContain(">Schéma</button>");
    expect(context).toContain(">Modèles</button>");
    expect(context).toContain(">Instructions</button>");
  });

  test("says once, in the bar of the report, that the report of the tab Rapport is being read", () => {
    const report = renderTab("report");
    // The first read takes seconds on a real folder: the row of the report is never two buttons alone.
    expect(report.match(/Lecture en cours…/g)?.length).toBe(1);
    expect(report).toMatch(/<div class="report-bar"><span class="report-label">Lecture en cours…<\/span><div class="report-bar-actions">/);
    expect(report).not.toMatch(/<div class="ptabs"[\s\S]*class="t-error"/);
  });
});
