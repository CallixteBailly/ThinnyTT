import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectLaunchPlan, ProjectLaunchState, ProjectLocalServer, ProjectRecord, ProjectServersView } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { ProjectServersBar, scriptChoices, type ProjectServersRead } from "../src/components/ProjectServersBar";
import { SimpleProjects } from "../src/components/SimpleProjects";
import { landed, nextReadDelayMs } from "../src/useProjectServers";

const MAIN = { script: "dev", tool: "pnpm", args: ["run", "dev"], label: "pnpm run dev" } as const;

const server = (port: number, managed = false, address = "127.0.0.1"): ProjectLocalServer => ({
  port,
  address,
  pid: 500,
  process: "node",
  managed,
});

const launch = (status: ProjectLaunchState["status"], output: string[] = [], exitCode: number | null = null): ProjectLaunchState => ({
  label: "pnpm run dev",
  status,
  startedAt: "2026-12-19T12:00:00.000Z",
  exitCode,
  output,
});

const view = (parts: Partial<ProjectServersView> = {}): ProjectServersView => ({
  servers: [],
  plan: { main: { ...MAIN }, others: [] },
  launch: null,
  ...parts,
});

const read = (parts: Partial<ProjectServersRead> = {}): ProjectServersRead => ({
  view: view(),
  error: null,
  busy: null,
  refusal: null,
  ...parts,
});

const html = (state: ProjectServersRead, lang: "fr" | "en" = "fr") =>
  renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(ProjectServersBar, { read: state, onLaunch: () => undefined, onStop: () => undefined }),
    ),
  );

const record = (): ProjectRecord => ({
  id: "p1",
  name: "demo",
  path: "/Users/me/Projects/demo",
  defaultAgent: "claude",
  gitBranch: null,
  instructions: "",
  createdAt: "2026-12-19T12:00:00.000Z",
  updatedAt: "2026-12-19T12:00:00.000Z",
});

/** The page of one project, as the Simple draws it. */
const simplePage = (state: ProjectServersRead) =>
  renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(SimpleProjects, {
        lang: "fr",
        projects: [record()],
        sessions: [],
        openProjectId: "p1",
        refreshKey: 0,
        journal: null,
        error: null,
        servers: { ...state, launch: () => undefined, stop: () => undefined },
        onOpenProject: () => undefined,
        onBack: () => undefined,
        onSelectSession: () => undefined,
      }),
    ),
  );

describe("The bar of the local servers of a project", () => {
  test("says that nothing runs, and launches what it knows of the project", () => {
    const page = html(read());
    expect(page).toContain("Aucun serveur local ne tourne.");
    expect(page).toContain("pnpm run dev");
    expect(page).toContain('class="btn btn-sm btn-go"');
    expect(page).not.toContain("Arrêter");
  });

  test("shows a server started elsewhere, opens it, and offers neither to stop it nor to launch another", () => {
    const page = html(read({ view: view({ servers: [server(3000)] }) }));
    expect(page).toContain('<code class="psv-host">localhost:3000</code>');
    expect(page).toContain('data-psv-open="http://localhost:3000"');
    expect(page).toContain("Démarré hors de ThinnyTT");
    expect(page).not.toContain("Aucun serveur local ne tourne.");
    expect(page).not.toContain("Arrêter");
    expect(page).not.toContain("btn-go");
  });

  test("keeps the address of a server that listens on neither localhost nor the loopback", () => {
    const page = html(read({ view: view({ servers: [server(3000, false, "192.168.1.8")] }) }));
    expect(page).toContain('<code class="psv-host">192.168.1.8:3000</code>');
    expect(page).toContain('data-psv-open="http://192.168.1.8:3000"');
  });

  test("names the process that listens on each row, so that the owner knows what listens there", () => {
    const python = { ...server(47420), pid: 27267, process: "Python" };
    const page = html(read({ view: view({ servers: [server(3000, true), python] }) }));
    expect(page).toContain('<span class="psv-process" title="node">node</span><code class="psv-host">localhost:3000</code>');
    expect(page).toContain('<span class="psv-process" title="Python">Python</span><code class="psv-host">localhost:47420</code>');
  });

  test("while only helpers of a host application listen from the folder, says their ports apart and still launches", () => {
    const page = html(read({ view: view({ helpers: [{ process: "ZCode Helper", portCount: 8 }] }) }));
    expect(page).toContain("Aucun serveur local ne tourne.");
    expect(page).toContain("Écartés : 8 ports de ZCode Helper, un outil et non un serveur du projet.");
    expect(page).toContain("btn-go");
    expect(page).toContain("pnpm run dev");

    const one = html(read({ view: view({ helpers: [{ process: "Code Helper (Plugin)", portCount: 1 }] }) }), "en");
    expect(one).toContain("Left out: 1 port of Code Helper (Plugin), a tool and not a server of the project.");

    // Two tools at once: one note, which says each of them once.
    const both = html(
      read({ view: view({ helpers: [{ process: "Code Helper (Plugin)", portCount: 1 }, { process: "ZCode Helper", portCount: 8 }] }) }),
    );
    expect(both).toContain("Écartés : 1 port de Code Helper (Plugin), 8 ports de ZCode Helper, un outil et non un serveur du projet.");
    expect(both.split("un outil et non un serveur").length - 1).toBe(1);

    // A server of the project runs: the helpers have nothing to explain, and the launch is closed.
    const running = html(read({ view: view({ servers: [server(3000)], helpers: [{ process: "ZCode Helper", portCount: 8 }] }) }));
    expect(running).not.toContain("Écartés");
    expect(running).not.toContain("btn-go");

    // A daemon older than this answer says nothing of them, and the bar stands.
    const { helpers, ...older } = view({ helpers: [{ process: "ZCode Helper", portCount: 8 }] });
    expect(html(read({ view: older }))).toContain("Aucun serveur local ne tourne.");

    // The name comes from the machine: a sign of the replace inside it is written as it is.
    const odd = html(read({ view: view({ helpers: [{ process: "X Helper $&", portCount: 2 }] }) }));
    expect(odd).toContain("Écartés : 2 ports de X Helper $&amp;, un outil et non un serveur du projet.");
  });

  test("says a server of ThinnyTT is starting before anything listens, and lets it be stopped", () => {
    const page = html(read({ view: view({ launch: launch("starting") }) }));
    expect(page).toContain("Démarrage de pnpm run dev en cours…");
    expect(page).toContain("Arrêter");
    expect(page).not.toContain("btn-go");
  });

  test("shows the server ThinnyTT launched once it listens, and lets it be stopped", () => {
    const page = html(read({ view: view({ servers: [server(5173, true)], launch: launch("running") }) }));
    expect(page).toContain('<code class="psv-host">localhost:5173</code>');
    expect(page).toContain("Arrêter");
    expect(page).not.toContain("Démarré hors de ThinnyTT");
  });

  test("tells how a server failed, with its last lines behind a disclosure, and launches again", () => {
    const page = html(read({ view: view({ launch: launch("exited", ["Error: port 3000 is in use"], 1) }) }));
    expect(page).toContain("Le serveur s&#x27;est arrêté (code 1).");
    expect(page).toContain("Error: port 3000 is in use");
    expect(page).toContain("Voir la sortie");
    expect(page).toContain("btn-go");
  });

  test("tells that a server stopped even when it was killed and left no exit code", () => {
    const page = html(read({ view: view({ launch: launch("exited") }) }));
    expect(page).toContain("Le serveur s&#x27;est arrêté.");
    expect(page).not.toContain("(code");
    expect(page).toContain("btn-go");
  });

  test("offers the scripts of the project by their name, in the select of the console, when it has no main one", () => {
    const plan: ProjectLaunchPlan = {
      main: null,
      others: [
        { script: "dev:ui", tool: "bun", args: ["run", "dev:ui"], label: "bun run dev:ui" },
        // Nothing is launched for a choice without a name: the daemon only takes a name.
        { script: null, tool: "bun", args: ["run", "x"], label: "bun run x" },
      ],
    };
    const page = html(read({ view: view({ plan }) }));
    // The menu of the console opens on a click: closed, only its trigger is drawn.
    expect(page).toContain('role="combobox"');
    expect(page).toContain('aria-label="Script à lancer"');
    expect(page).toContain("btn-go");
    // Launch waits for a choice: the button beside the select is disabled while none is made.
    expect(page).toMatch(/class="btn btn-sm btn-go" disabled=""/);
    expect(scriptChoices(plan)).toEqual([{ value: "dev:ui", label: "dev:ui", hint: "bun run dev:ui" }]);
  });

  test("says when it knows no command for a project, and launches nothing", () => {
    const page = html(read({ view: view({ plan: { main: null, others: [] } }) }));
    expect(page).toContain("Aucune commande de lancement reconnue pour ce projet.");
    expect(page).not.toContain("btn-go");
  });

  test("says when the ports could not be read, and why", () => {
    const page = html(read({ view: null, error: "HTTP 500" }));
    expect(page).toContain("Les ports locaux n&#x27;ont pas pu être lus.");
    expect(page).toContain("HTTP 500");
    expect(page).not.toContain("btn-go");
  });

  test("says a refusal of the daemon in the words of the interface", () => {
    const page = html(read({ refusal: { code: "already_running", message: "A server ThinnyTT launched still runs for this project." } }));
    expect(page).toContain("Un serveur lancé par ThinnyTT tourne déjà.");
    expect(page).not.toContain("still runs for this project");
  });

  test("speaks English when the interface does", () => {
    const page = html(read(), "en");
    expect(page).toContain("No local server is running.");
    expect(page).toContain("Launch");
  });

  test("reads again sooner while a server of ThinnyTT is starting", () => {
    expect(nextReadDelayMs(view())).toBe(5000);
    expect(nextReadDelayMs(view({ launch: launch("starting") }))).toBe(1500);
    expect(nextReadDelayMs(view({ launch: launch("running") }))).toBe(5000);
    expect(nextReadDelayMs(null)).toBe(5000);
  });

  test("an answer of a launch or of a stop lands on the project it was asked for, never on the one shown since", () => {
    const before = { id: "p1", view: view(), error: null, busy: "stop" as const, refusal: null };
    expect(landed(before, "p1", { busy: null })).toEqual({ ...before, busy: null });
    // The page moved to another project while the stop ran: that one keeps what it shows.
    expect(landed(before, "p2", { busy: null, view: view({ servers: [server(3000)] }) })).toBe(before);
  });

  test("says of a server ThinnyTT launched that no port is read, when it serves none", () => {
    const page = html(read({ view: view({ launch: launch("running") }) }));
    expect(page).toContain("ThinnyTT a lancé pnpm run dev : aucun port n&#x27;est lu.");
    expect(page).toContain("Arrêter");
  });

  test("keeps what it knew when the ports could not be read again, and says so", () => {
    const page = html(read({ view: view({ servers: [server(3000)] }), error: "HTTP 503" }));
    expect(page).toContain('<code class="psv-host">localhost:3000</code>');
    expect(page).toContain("Les ports locaux n&#x27;ont pas pu être lus.");
  });

  test("stands in the page of a project of the Simple, where the owner opens it, above its tabs", () => {
    const page = simplePage(read());
    expect(page).toContain("Aucun serveur local ne tourne.");
    expect(page).toContain("pnpm run dev");
    expect(page.indexOf('class="psv"')).toBeLessThan(page.indexOf('class="seg" role="group"'));

    const running = simplePage(read({ view: view({ servers: [server(5173, true)], launch: launch("running") }) }));
    expect(running).toContain('<code class="psv-host">localhost:5173</code>');
    expect(running).toContain("Arrêter");

    // The list of the projects carries no bar: only the page of one of them does.
    const list = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SimpleProjects, {
          lang: "fr",
          projects: [record()],
          sessions: [],
          openProjectId: null,
          refreshKey: 0,
          journal: null,
          error: null,
          onOpenProject: () => undefined,
          onBack: () => undefined,
          onSelectSession: () => undefined,
        }),
      ),
    );
    expect(list).not.toContain('class="psv"');
  });
});
