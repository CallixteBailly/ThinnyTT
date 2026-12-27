import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectFoundAddress, ProjectLink, ProjectLocalServer, ProjectRecord, ScheduleRecord, SessionStatus } from "@thinnytt/shared";
import type { UiSession } from "../src/api";
import { SimpleProjects } from "../src/components/SimpleProjects";
import { LangProvider } from "../src/i18n";
import { idleLine, projectActivityMs, projectsByActivity } from "../src/projectUtils";

function render(lang: "fr" | "en", element: ReactElement): string {
  // The static markup writes the apostrophe as an entity: the words are read back as they are written.
  return renderToStaticMarkup(createElement(LangProvider, { lang }, element)).replaceAll("&#x27;", "'");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const AT = "2026-01-01T00:00:00.000Z";
const noop = () => undefined;

const project = (id: string, name: string, lastActivityAt?: string, updatedAt = AT): ProjectRecord => ({
  id,
  name,
  path: `/Users/you/Projects/${name}`,
  defaultAgent: "claude",
  gitBranch: null,
  instructions: "",
  createdAt: updatedAt,
  updatedAt,
  ...(lastActivityAt === undefined ? {} : { lastActivityAt }),
});

/** A moment counted back from the real clock, five seconds past each round unit so the floor never falls short. */
const ago = (ms: number) => new Date(Date.now() - ms - 5_000).toISOString();

const session = (id: string, projectId: string, status: SessionStatus): UiSession =>
  ({
    id,
    projectId,
    projectName: projectId,
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp",
    worktreePath: null,
    title: id,
    status,
    origin: "discovered",
    lastSummary: "",
    closedAt: null,
    archivedAt: null,
    missionId: null,
    createdAt: AT,
    updatedAt: AT,
    lastActivityAt: AT,
  }) as UiSession;

const server = (port: number, pid = 4242): ProjectLocalServer => ({ port, address: "127.0.0.1", pid, process: "node", managed: false });

/** A task of a project. One that ran reached a session, and has a report to open. */
const schedule = (id: string, projectId: string | null, title: string, ran = true): ScheduleRecord =>
  ({
    id,
    projectId,
    title,
    sessionId: ran ? `session-${id}` : null,
    lastSessionId: ran ? `session-${id}` : null,
    lastRunAt: ran ? "2026-12-27T08:00:00.000Z" : null,
    updatedAt: "2026-12-20T08:00:00.000Z",
  }) as ScheduleRecord;

/** What the daemon answered of what the folders of the projects tell: who listens on the machine, and the addresses they declare, by project. */
const listenings = (servers: Record<string, ProjectLocalServer[]>, found: Record<string, ProjectFoundAddress[]> = {}) => ({ servers, found, error: null });

const list = (lang: "fr" | "en", projects: ProjectRecord[], sessions: UiSession[] = [], actions: Record<string, unknown> = {}) =>
  render(
    lang,
    createElement(SimpleProjects, {
      lang,
      projects,
      sessions,
      openProjectId: null,
      refreshKey: 0,
      journal: null,
      error: null,
      onOpenProject: noop,
      onBack: noop,
      onSelectSession: noop,
      ...actions,
    } as never),
  );

/** The names of the projects, in the order the list draws them. */
const names = (html: string) => (html.match(/<b>[^<]+<\/b>/g) ?? []).map((name) => name.slice(3, -4));

/** The markup of the card of one project. */
const card = (html: string, id: string) => {
  const start = html.indexOf(`data-project-id="${id}"`);
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</li>", start));
};

describe("the last activity of a project", () => {
  test("is the moment the daemon gives, else the last change of its record, and zero when neither reads", () => {
    expect(projectActivityMs({ lastActivityAt: "2026-12-20T10:00:00.000Z", updatedAt: AT })).toBe(Date.parse("2026-12-20T10:00:00.000Z"));
    expect(projectActivityMs({ updatedAt: "2026-06-01T00:00:00.000Z" })).toBe(Date.parse("2026-06-01T00:00:00.000Z"));
    expect(projectActivityMs({ lastActivityAt: "", updatedAt: "" })).toBe(0);
  });

  test("puts the most recent first, then two of the same moment by their name, and changes nothing in the list it was given", () => {
    const old = project("old", "Ancien", "2026-03-01T10:00:00.000Z");
    const recent = project("recent", "Récent", "2026-12-26T10:00:00.000Z");
    const middle = project("middle", "Milieu", "2026-08-01T10:00:00.000Z");
    const unnamed = project("unnamed", "Sans activité", undefined, "2026-02-01T10:00:00.000Z");
    const zeta = project("zeta", "Zéta", "2026-08-01T10:00:00.000Z");
    const given = [old, recent, middle, unnamed, zeta];
    // Without a moment of activity, the project is read by the change of its record: February, older than March.
    expect(projectsByActivity(given).map((item) => item.id)).toEqual(["recent", "middle", "zeta", "old", "unnamed"]);
    expect(given.map((item) => item.id)).toEqual(["old", "recent", "middle", "unnamed", "zeta"]);
  });
});

describe("how long a project waited", () => {
  const NOW = Date.parse("2026-12-27T12:00:00.000Z");

  test.each([
    [30_000, "Inactif depuis moins d'une minute", "Idle for under a minute"],
    [5 * MINUTE, "Inactif depuis 5 min", "Idle for 5 min"],
    [3 * HOUR, "Inactif depuis 3 h", "Idle for 3 h"],
    [1 * DAY, "Inactif depuis 1 jour", "Idle for 1 day"],
    [3 * DAY, "Inactif depuis 3 jours", "Idle for 3 days"],
    [2 * 7 * DAY, "Inactif depuis 2 sem.", "Idle for 2 wk"],
  ])("%i ms of inactivity", (idle, fr, en) => {
    const at = NOW - idle;
    expect(idleLine(at, "fr", NOW)).toBe(fr);
    expect(idleLine(at, "en", NOW)).toBe(en);
  });

  test("past six weeks, says the date of the last activity", () => {
    const at = Date.parse("2026-10-05T08:00:00.000Z");
    expect(idleLine(at, "fr", NOW)).toBe("Inactif depuis le 5 octobre 2026");
    expect(idleLine(at, "en", NOW)).toBe("Idle since 5 October 2026");
  });

  test("a moment that is not read says nothing, and one to come waits less than a minute", () => {
    expect(idleLine(0, "fr", NOW)).toBe("");
    expect(idleLine(NOW + HOUR, "fr", NOW)).toBe("Inactif depuis moins d'une minute");
  });
});

describe("the list of the projects of the Simple", () => {
  test("shows the most recent first, by the last activity the daemon gives, else by the last change of the record", () => {
    const html = list("fr", [
      project("old", "Ancien", ago(9 * DAY)),
      project("recent", "Récent", ago(2 * HOUR)),
      project("middle", "Milieu", ago(3 * DAY)),
      project("unnamed", "Sans activité", undefined, ago(40 * DAY)),
    ]);
    expect(names(html)).toEqual(["Récent", "Milieu", "Ancien", "Sans activité"]);
  });

  test("says since when each project is idle, and the moment of its last activity under the pointer", () => {
    const html = list("fr", [project("a", "Alpha", ago(3 * DAY)), project("b", "Beta", ago(50 * MINUTE))]);
    expect(card(html, "a")).toContain("Inactif depuis 3 jours");
    expect(card(html, "b")).toContain("Inactif depuis 50 min");
    expect(card(html, "a")).toMatch(/title="[^"]*2026/);
    // A project where nothing runs says so, then since when it waits.
    expect(card(html, "a")).toMatch(/<span>Rien en cours<\/span><span aria-hidden="true">·<\/span>/);
  });

  test("says the wait in English as well", () => {
    const html = list("en", [project("a", "Alpha", ago(6 * HOUR))]);
    expect(card(html, "a")).toContain("Idle for 6 h");
  });

  test("a project at work says what runs and is never said idle", () => {
    const html = list("fr", [project("a", "Alpha", ago(5 * DAY))], [
      session("s1", "a", "running"),
      session("s2", "a", "running"),
      session("s3", "a", "waiting_approval"),
    ]);
    const alpha = card(html, "a");
    expect(alpha).toContain("2 en cours");
    expect(alpha).toContain("1 en attente");
    expect(alpha).not.toContain("Inactif depuis");
  });

  test("a project that only waits for its owner says it, then how long it waited", () => {
    const html = list("fr", [project("a", "Alpha", ago(20 * MINUTE))], [session("s1", "a", "waiting_approval"), session("s2", "a", "completed")]);
    const alpha = card(html, "a");
    expect(alpha).toContain("1 en attente");
    expect(alpha).toContain("Inactif depuis 20 min");
  });

  test("carries its actions at rest, the one that destroys apart from the others, and no link to copy", () => {
    const html = list("fr", [project("a", "Alpha", ago(DAY))], [], {
      onDeleteProject: async () => undefined,
      onRevealProject: async () => undefined,
    });
    const alpha = card(html, "a");
    expect(alpha).toContain("Ouvrir le journal");
    expect(alpha).toContain(">Finder<");
    // Nothing is copied any more: what the project exposes opens in one click, on the line under its path.
    expect(alpha).not.toContain("Copier le lien");
    expect(alpha).not.toContain("thinnytt://");
    expect(alpha).toMatch(/class="mini-btn is-destructive"[^>]*>Supprimer</);
    expect(alpha).not.toContain("Son dossier reste sur le Mac");
  });

  test("names its actions in English too", () => {
    const html = list("en", [project("a", "Alpha", ago(DAY))], [], {
      onDeleteProject: async () => undefined,
      onRevealProject: async () => undefined,
    });
    const alpha = card(html, "a");
    expect(alpha).toContain("Open the journal");
    expect(alpha).not.toContain("Copy link");
    expect(alpha).toMatch(/class="mini-btn is-destructive"[^>]*>Delete</);
  });

  test("offers no way to delete nor to show a folder when the shell gives none", () => {
    const html = list("fr", [project("a", "Alpha", ago(DAY))]);
    const alpha = card(html, "a");
    expect(alpha).toContain("Ouvrir le journal");
    expect(alpha).not.toContain(">Finder<");
    expect(alpha).not.toContain(">Supprimer<");
  });
});

describe("what one click opens on the card of a project", () => {
  const withLinks = (links: ProjectLink[]): ProjectRecord => ({ ...project("a", "Alpha", ago(DAY)), links });

  test("draws no line while nothing listens from the folder, no address is kept and no task ran", () => {
    const html = list("fr", [project("a", "Alpha", ago(DAY))], [], {
      listenings: listenings({}),
      schedules: [schedule("s1", "a", "Veille du matin", false)],
      onOpenSchedulePage: noop,
    });
    expect(card(html, "a")).not.toContain("nod-item-dests");
  });

  test("names each server that listens from the folder, and none of another project", () => {
    const html = list("fr", [project("a", "Alpha", ago(DAY)), project("b", "Beta", ago(DAY))], [], {
      listenings: listenings({ a: [server(5173), server(3000, 5151)] }),
    });
    const alpha = card(html, "a");
    expect(alpha).toMatch(
      /<div class="nod-item-dests" data-dests="2"><button type="button" class="nod-dest is-code" data-dest="server" data-url="http:\/\/localhost:5173" title="Ouvre http:\/\/localhost:5173 dans le navigateur">localhost:5173<\/button>/
    );
    expect(alpha).toMatch(/data-dest="server" data-url="http:\/\/localhost:3000"[^>]*>localhost:3000<\/button><\/div>/);
    // The server of Beta listens for Beta alone.
    expect(card(html, "b")).not.toContain("nod-dest");
  });

  test("names the addresses kept on the project before its servers", () => {
    const html = list(
      "fr",
      [withLinks([
        { id: "l1", label: "Production", url: "https://alpha.example.com" },
        { id: "l2", label: "Démo", url: "https://demo.example.com/app" },
      ])],
      [],
      { listenings: listenings({ a: [server(5173)] }) },
    );
    const alpha = card(html, "a");
    expect(alpha).toMatch(
      /<button type="button" class="nod-dest" data-dest="address" data-url="https:\/\/alpha\.example\.com" title="Ouvre https:\/\/alpha\.example\.com dans le navigateur">Production<\/button>/
    );
    expect(alpha).toMatch(/data-dest="address" data-url="https:\/\/demo\.example\.com\/app"[^>]*>Démo<\/button>/);
    expect(alpha.match(/data-dests="3"/)).not.toBeNull();
    // The addresses first, then the servers.
    expect(alpha.indexOf(">Production<")).toBeLessThan(alpha.indexOf(">localhost:5173<"));
  });

  test("names, after the ones kept and before its server, the addresses its folder declares: a found one where one is kept is left out", () => {
    const html = list("fr", [project("a", "Alpha", ago(DAY)), project("b", "Beta", ago(DAY))], [], {
      listenings: listenings(
        { a: [server(5173)] },
        {
          a: [
            { url: "https://www.alpha.example.com", label: "production", source: ".env.production" },
            { url: "https://alpha.vercel.app", label: "vercel", source: ".vercel/project.json" },
          ],
          b: [{ url: "https://beta.example.com", label: "site", source: "CNAME" }],
        },
      ),
    });
    const alpha = card(html, "a");
    expect(alpha).toMatch(
      /<div class="nod-item-dests" data-dests="3"><button type="button" class="nod-dest" data-dest="found" data-url="https:\/\/www\.alpha\.example\.com" data-found="\.env\.production" aria-label="Production www\.alpha\.example\.com" title="Ouvre https:\/\/www\.alpha\.example\.com dans le navigateur"><span class="nod-dest-kind">Production<\/span>www\.alpha\.example\.com<\/button>/
    );
    expect(alpha).toMatch(/data-dest="found" data-url="https:\/\/alpha\.vercel\.app"[^>]*><span class="nod-dest-kind">Vercel<\/span>alpha\.vercel\.app<\/button>/);
    expect(alpha).toMatch(/<button type="button" class="nod-dest is-code" data-dest="server" data-url="http:\/\/localhost:5173"[^>]*>localhost:5173<\/button><\/div>/);
    // Each project is given what its own folder declares.
    expect(card(html, "b")).toMatch(/data-dest="found" data-url="https:\/\/beta\.example\.com" data-found="CNAME"[^>]*><span class="nod-dest-kind">Site<\/span>beta\.example\.com<\/button>/);
  });

  test("names the report of each task of the project that ran, and no other", () => {
    const html = list("fr", [project("a", "Alpha", ago(DAY))], [], {
      listenings: listenings({}),
      schedules: [schedule("s1", "a", "Veille du matin"), schedule("s2", "b", "Autre projet"), schedule("s3", "a", "Jamais lancée", false), schedule("s4", null, "Sans projet")],
      onOpenSchedulePage: noop,
    });
    const alpha = card(html, "a");
    // The kind is said before the name: a report is read in the console, not in the browser.
    expect(alpha).toMatch(
      /<button type="button" class="nod-dest" data-dest="report" data-schedule="s1" title="Ouvre le rapport de Veille du matin, dans ThinnyTT"><span class="nod-dest-kind">Rapport<\/span>Veille du matin<\/button>/
    );
    expect(alpha).not.toContain("Autre projet");
    expect(alpha).not.toContain("Jamais lancée");
    expect(alpha).not.toContain("Sans projet");
  });

  test("names no report when the shell gives no way to open one", () => {
    const html = list("fr", [project("a", "Alpha", ago(DAY))], [], {
      listenings: listenings({}),
      schedules: [schedule("s1", "a", "Veille du matin")],
    });
    expect(card(html, "a")).not.toContain("nod-dest");
  });

  test("says the kind of a report in English too", () => {
    const html = list("en", [project("a", "Alpha", ago(DAY))], [], {
      listenings: listenings({}),
      schedules: [schedule("s1", "a", "Morning watch")],
      onOpenSchedulePage: noop,
    });
    expect(card(html, "a")).toMatch(/<span class="nod-dest-kind">Report<\/span>Morning watch<\/button>/);
  });
});
