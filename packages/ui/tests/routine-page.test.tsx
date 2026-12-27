import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildRoutinePageHtml,
  routineEntryLine,
  routineEntryReason,
  routineHead,
  routineWhen,
  type RoutineEntry,
  type RoutinePageModel,
  type RoutineProposal,
  type ScheduleRecord,
  type SessionRecord,
} from "@thinnytt/shared";
import { RoutinePage, routineCanAsk, routineProposalToken, routineStateToken } from "../src/components/RoutinePage";
import { ScheduleRunLine, SchedulesPanel } from "../src/components/SchedulesPanel";
import { SessionPage } from "../src/components/SessionPage";
import { LangProvider } from "../src/i18n";
import { routineFailure, scheduleOfSession, type RoutinePageHost } from "../src/useRoutinePage";

function render(lang: "fr" | "en", element: ReactElement): string {
  // The static markup writes the apostrophe as an entity: the words are read back as they are written.
  return renderToStaticMarkup(createElement(LangProvider, { lang }, element)).replaceAll("&#x27;", "'");
}

// The moments of the fixtures stand around a round minute of the real clock: the words of the page
// name a day and an hour against that clock, so the expectations are built with its own words.
const NOW = Math.floor(Date.now() / 60_000) * 60_000;
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const T = {
  lastLaunch: at(-240),
  lastScheduled: at(-241),
  lastEnd: at(-213),
  previousLaunch: at(-1440),
  previousScheduled: at(-1441),
  previousEnd: at(-1420),
  missedLaunch: at(-2880),
  missedScheduled: at(-2881),
  proposal: at(-213),
  decided: at(-1443),
  wake: at(-173),
  typedLaunch: at(-4000),
  typedEnd: at(-3995),
  nextRun: at(1200),
};

const schedule: ScheduleRecord = {
  id: "sch-job",
  title: "Veille du matin",
  prompt: "Lance la collecte et produis un rapport lisible.",
  agentType: "claude",
  projectId: null,
  cwd: null,
  timing: { kind: "daily", time: "08:00" },
  target: "reuse",
  goal: null,
  enabled: true,
  sessionId: "ses-job",
  lastSessionId: "ses-job",
  lastRunAt: T.lastLaunch,
  nextRunAt: T.nextRun,
  runCount: 5,
  createdAt: at(-7000),
  updatedAt: T.lastLaunch,
};

function entry(overrides: Partial<RoutineEntry> = {}): RoutineEntry {
  return {
    id: "run-3",
    launchedAt: T.lastLaunch,
    scheduledFor: T.lastScheduled,
    manual: false,
    endedAt: T.lastEnd,
    outcome: "done",
    error: null,
    cause: null,
    sessionId: "ses-job",
    hasPage: true,
    headline: "30 nouveautés du projet",
    pending: null,
    wakeAt: null,
    wakes: 0,
    ...overrides,
  };
}

const entries: RoutineEntry[] = [
  entry(),
  entry({
    id: "run-2",
    launchedAt: T.previousLaunch,
    scheduledFor: T.previousScheduled,
    endedAt: T.previousEnd,
    headline: "28 nouveautés du projet",
  }),
  entry({
    id: "run-1",
    launchedAt: T.missedLaunch,
    scheduledFor: T.missedScheduled,
    endedAt: null,
    outcome: "missed",
    hasPage: false,
    headline: null,
    error: `Missed while ThinnyTT was closed: planned for ${T.missedScheduled}.`,
  }),
];

function proposal(overrides: Partial<RoutineProposal> = {}): RoutineProposal {
  return {
    id: "p1",
    scheduleId: "sch-job",
    source: "agent",
    runId: "run-3",
    title: "Ajouter le source dans le tableau",
    why: "Aucune nouveauté ne le donne aujourd'hui.",
    order: "Dans veille.mjs, ajoute une colonne.",
    acceptance: ["Chaque nouveauté porte son source", "Les tableaux listent les nouveautés"],
    verifyCommand: "node --test",
    patch: { onlyWhenChanged: true },
    state: "proposed",
    sessionId: null,
    createdAt: T.proposal,
    decidedAt: null,
    ...overrides,
  };
}

function model(overrides: Partial<RoutinePageModel> = {}): RoutinePageModel {
  return {
    schedule,
    file: { path: "/Users/me/.thinnytt/routines/sch-job/index.html", written: true },
    updatedAt: T.lastEnd,
    state: "done",
    latest: entries[0]!,
    counts: { runs: 5, pages: 3, failed: 0, missed: 1, skipped: 0 },
    current: {
      runId: "run-3",
      at: T.lastEnd,
      reportHtml: "<h1>30 nouveautés du projet</h1><p class=\"r-lead\">Dont 4 en remote.</p>",
      recap: "- 30 nouveautés.\n- le projet d'abord.",
      headline: "30 nouveautés du projet",
    },
    changes: {
      previousRunId: "run-2",
      previousAt: T.previousEnd,
      added: ["30 nouveautés du projet", "Dont 4 en remote."],
      removed: ["28 nouveautés du projet"],
    },
    latestAnswer: null,
    entries,
    proposals: [
      proposal(),
      proposal({
        id: "p2",
        state: "done",
        title: "Corriger les titres de zone du rapport",
        order: "",
        acceptance: [],
        verifyCommand: null,
        patch: null,
        decidedAt: T.decided,
        sessionId: "ses-build",
      }),
      proposal({ id: "p3", state: "refused", title: "Refusée avant", decidedAt: at(-2880) }),
    ],
    links: null,
    truncated: false,
    ...overrides,
  };
}

function host(overrides: Partial<RoutinePageHost> = {}): RoutinePageHost {
  return {
    model: null,
    error: null,
    pickedId: null,
    run: null,
    pick: () => undefined,
    deciding: null,
    decide: () => undefined,
    asking: null,
    askPage: () => undefined,
    showFile: () => undefined,
    ...overrides,
  };
}

const session: SessionRecord = {
  id: "ses-job",
  projectId: null,
  projectName: null,
  agentType: "claude",
  nativeSessionId: null,
  cwd: "/tmp",
  worktreePath: null,
  title: "Veille du matin",
  status: "completed",
  origin: "managed",
  lastSummary: "",
  missionId: null,
  closedAt: null,
  archivedAt: null,
  createdAt: at(-3000),
  updatedAt: T.lastEnd,
  lastActivityAt: T.lastEnd,
  lastTurnMs: null,
  costUsd: null,
  recapAt: null,
};

const noop = () => undefined;

function sessionProps(overrides: Record<string, unknown> = {}) {
  return {
    session: session as Parameters<typeof SessionPage>[0]["session"],
    messages: [],
    approvals: [],
    diff: "",
    streamingText: "",
    onCancelSession: noop,
    onRetrySession: noop,
    onCloseSession: noop,
    onReopenSession: noop,
    onArchiveSession: noop,
    onResolveApproval: noop,
    ...overrides,
  };
}

describe("The state of a run and of a proposal", () => {
  test("takes the colour of its state among those of the console", () => {
    expect(routineStateToken("running")).toBe("running");
    expect(routineStateToken("pending")).toBe("waiting");
    expect(routineStateToken("done")).toBe("completed");
    expect(routineStateToken("unchanged")).toBe("completed");
    expect(routineStateToken("failed")).toBe("error");
    expect(routineStateToken("unfinished")).toBe("error");
    expect(routineStateToken("missed")).toBe("error");
    expect(routineStateToken("silent")).toBe("idle");
    expect(routineStateToken("never")).toBe("idle");
    expect(routineProposalToken("proposed")).toBe("waiting");
    expect(routineProposalToken("accepted")).toBe("running");
    expect(routineProposalToken("done")).toBe("completed");
    expect(routineProposalToken("failed")).toBe("error");
    expect(routineProposalToken("refused")).toBe("idle");
  });

  test("the page of a run is asked for by hand when its order ended and wrote none", () => {
    expect(routineCanAsk(entry({ outcome: "pending", hasPage: false }))).toBe(true);
    expect(routineCanAsk(entry({ outcome: "silent", hasPage: false }))).toBe(true);
    expect(routineCanAsk(entry({ outcome: "unfinished", hasPage: false }))).toBe(true);
    expect(routineCanAsk(entry({ outcome: "done" }))).toBe(false);
    expect(routineCanAsk(entry({ outcome: "running", hasPage: false }))).toBe(false);
    expect(routineCanAsk(entry({ outcome: "failed", hasPage: false }))).toBe(false);
  });

  test("a run says the title of its page, else why it wrote none, as the file says it", () => {
    expect(routineEntryLine(entries[0]!, "fr")).toBe("30 nouveautés du projet");
    expect(routineEntryLine(entries[2]!, "fr")).toBe(routineEntryReason(entries[2]!, "fr"));
    expect(routineEntryLine(entries[2]!, "fr")).toContain("Manquée pendant la fermeture de ThinnyTT");
    expect(routineEntryLine(entries[2]!, "en")).toContain("Missed while ThinnyTT was closed");
    expect(routineEntryLine(entry({ hasPage: false, headline: null, manual: true }), "fr")).toBe("Demande dans la session");
    // What the agent said about the work it left running stands in when it wrote no page.
    expect(
      routineEntryLine(entry({ outcome: "pending", hasPage: false, headline: null, pending: { minutes: 45, note: "Collecte en cours" } }), "fr")
    ).toBe("Collecte en cours");
    expect(routineEntryLine(entry({ outcome: "silent", hasPage: false, headline: "La collecte tourne encore." }), "fr")).toBe(
      "La collecte tourne encore."
    );
    expect(routineEntryLine(entry({ outcome: "silent", hasPage: false, headline: null }), "fr")).toBe("Cette exécution n'a écrit aucune page.");
    // The file the daemon writes says the same line for the same run.
    const file = buildRoutinePageHtml({ model: model(), lang: "fr", agentName: "Claude" });
    expect(file).toContain(routineEntryLine(entries[2]!, "fr"));
  });

  test("a refusal of the daemon is said in the language of the console, and another failure by its message", () => {
    expect(routineFailure(Object.assign(new Error("The session of this run is at work."), { code: "session_busy" }), "fr")).toBe(
      "La session de cette exécution est au travail."
    );
    expect(routineFailure(Object.assign(new Error("Run not found."), { code: "run_unknown" }), "en")).toBe("Run not found.");
    expect(
      routineFailure(Object.assign(new Error("Another improvement is still being built."), { code: "build_busy" }), "fr")
    ).toBe("Une autre amélioration de cette tâche se construit encore. Valide celle-ci quand elle est finie.");
    expect(routineFailure(new Error("ECONNREFUSED"), "fr")).toBe("ECONNREFUSED");
    expect(routineFailure("bof", "fr")).toBe("bof");
  });
});

describe("The page of a scheduled task in the console", () => {
  test("draws the same head and the same figures as the file the daemon writes", () => {
    const page = model();
    const html = render("fr", createElement(RoutinePage, { host: host(), model: page }));
    const head = routineHead({ model: page, lang: "fr", agentName: "Claude" });
    expect(html).toContain("Tâche planifiée · chaque jour à 08:00 · Agent Claude · une seule session pour toutes les exécutions");
    expect(html).toContain(">À jour</span>");
    expect(html).toContain(`<span>${head.lastRun}</span><span>${head.nextRun}</span>`);
    const file = buildRoutinePageHtml({ model: page, lang: "fr", agentName: "Claude" });
    for (const figure of head.figures) {
      // Each figure reads its label and the value of the model, in the console and in the file.
      expect(html).toContain(`<dt>${figure.label}</dt><dd>${figure.value}</dd>`);
      expect(file).toContain(`<dt>${figure.label}</dt><dd>${figure.value}</dd>`);
    }
    expect(html).toContain("<dt>Exécutions</dt><dd>5</dd>");
    expect(html).toContain("<dt>Pages écrites</dt><dd>3</dd>");
    expect(html).toContain("<dt>Échecs</dt><dd>0</dd>");
    expect(html).toContain("<dt>Manquées</dt><dd>1</dd>");
  });

  test("shows the page of the last run in a frame, its recap closed, and what changed since the page before", () => {
    const html = render("fr", createElement(RoutinePage, { host: host(), model: model() }));
    expect(html).toContain(`<h2 class="report-opener">Page écrite ${routineWhen(T.lastEnd, "fr")}</h2>`);
    expect(html).toMatch(/<iframe class="report-frame" title="Page de la tâche"/);
    // The page itself never reaches the markup of the console: it is drawn in its frame.
    expect(html).not.toContain("&lt;h1&gt;30 nouveautés");
    expect(html).toMatch(/<details class="report-annex"><summary>.*Résumé<\/summary><div class="report-recap-lines"><p>- 30 nouveautés\.<\/p><p>- le projet d'abord\.<\/p>/);
    expect(html).toContain(`<h2 class="report-opener">Par rapport à la page précédente (${routineWhen(T.previousEnd, "fr")})</h2>`);
    expect(html).toContain("2 lignes ajoutées, 1 lignes retirées");
    expect(html).toMatch(/<details class="report-annex" open="">.*lignes ajoutées<\/summary>/);
    expect(html).toContain("<li>Dont 4 en remote.</li>");
    expect(html).toContain("<li>28 nouveautés du projet</li>");
  });

  test("lists the history of the runs with their state, and names the file of the page with its two ways to show it", () => {
    const html = render("fr", createElement(RoutinePage, { host: host(), model: model() }));
    expect(html).toContain("Historique des exécutions");
    expect(html).toContain(
      `<i class="routine-mark is-completed" aria-hidden="true"></i><span class="routine-when">${routineWhen(T.lastLaunch, "fr")}</span><span class="routine-outcome t-completed">À jour</span><span class="routine-line-text">30 nouveautés du projet</span>`
    );
    expect(html).toContain('<i class="routine-mark is-error" aria-hidden="true"></i>');
    expect(html).toContain(routineEntryReason(entries[2]!, "fr"));
    expect(html).toContain("/Users/me/.thinnytt/routines/sch-job/index.html");
    expect(html).toMatch(/<button type="button" class="mini-btn"[^>]*>Afficher dans le Finder<\/button>/);
    expect(html).toMatch(/<button type="button" class="mini-btn"[^>]*>Ouvrir dans le navigateur<\/button>/);
    // The link of the page: a link of the app, which opens it in ThinnyTT, launched or not.
    expect(html).toMatch(
      /<button type="button" class="mini-btn" title="Le lien ouvre cette page dans ThinnyTT, même si l'app n'est pas lancée\."[^>]*>Copier le lien<\/button>/
    );
    // The runs share the session the page is read from: no link opens it again.
    expect(html).not.toContain("Ouvrir la session");
  });

  test("leaves the two ways to show the file off while the file is not written, and the link of the page on", () => {
    const html = render(
      "fr",
      createElement(RoutinePage, { host: host(), model: model({ file: { path: "/tmp/page.html", written: false } }) })
    );
    expect(html).toMatch(
      /<button type="button" class="mini-btn" disabled="" title="Le fichier de la page n'est pas encore écrit\."[^>]*>Afficher dans le Finder<\/button>/
    );
    expect(html).toMatch(
      /<button type="button" class="mini-btn" disabled="" title="Le fichier de la page n'est pas encore écrit\."[^>]*>Ouvrir dans le navigateur<\/button>/
    );
    // The link opens the page in the console, which stands whether or not its file is written.
    expect(html).toMatch(/<button type="button" class="mini-btn" title="[^"]*ThinnyTT[^"]*"[^>]*>Copier le lien<\/button>/);
  });

  test("offers to validate or to refuse a proposal that waits, with what it changes, and says the ones decided", () => {
    const html = render("fr", createElement(RoutinePage, { host: host(), model: model(), onOpenSession: () => undefined }));
    expect(html).toContain("Améliorations proposées");
    expect(html).toContain(`Proposée par l'agent · ${routineWhen(T.proposal, "fr")} · <span class="t-waiting">Proposée</span>`);
    expect(html).toContain("Aucune nouveauté ne le donne aujourd'hui.");
    expect(html).toContain("Si tu la valides");
    expect(html).toContain('<p class="routine-answer">Dans veille.mjs, ajoute une colonne.</p>');
    expect(html).toContain("Critères d'acceptation");
    expect(html).toContain("<li>Chaque nouveauté porte son source</li>");
    expect(html).toContain("Commande de vérification");
    expect(html).toContain("<pre class=\"routine-command\">node --test</pre>");
    expect(html).toContain("Change la tâche");
    expect(html).toContain("<li>ne l'exécuter que si son résultat change</li>");
    // Validate and Refuse are there at rest, on the proposal that waits alone.
    expect(html).toMatch(/<button type="button" class="btn btn-sm btn-go" title="Valide la proposition[^"]*">Valider<\/button>/);
    expect(html).toMatch(/<button type="button" class="btn btn-sm">Refuser<\/button>/);
    expect(html.match(/>Valider<\/button>/g)?.length).toBe(1);
    expect(html.match(/>Refuser<\/button>/g)?.length).toBe(1);
    // Those decided say so, the one built names its session, and neither asks for a decision.
    expect(html).toContain(`Proposée par l'agent · ${routineWhen(T.proposal, "fr")} · <span class="t-completed">Faite</span> · Décidée ${routineWhen(T.decided, "fr")}`);
    expect(html).toMatch(
      /<button type="button" class="mini-btn" title="La session qui construit cette amélioration"[^>]*>Ouvrir la session<\/button>/
    );
    expect(html).toContain("<span class=\"t-idle\">Refusée</span>");
    // The words of the file about validating in the app say nothing here: the reader is in the app.
    expect(html).not.toContain("Une proposition se valide ou se refuse dans ThinnyTT");
  });

  test("keeps both buttons off while a decision is on its way", () => {
    const html = render("fr", createElement(RoutinePage, { host: host({ deciding: "p1" }), model: model() }));
    expect(html).toMatch(/<button type="button" class="btn btn-sm btn-go" title="[^"]*" disabled="">Valider<\/button>/);
    expect(html).toMatch(/<button type="button" class="btn btn-sm" disabled="">Refuser<\/button>/);
  });

  test("lets an improvement that failed be validated again or refused, and says of one that waits again why it came back", () => {
    const html = render(
      "fr",
      createElement(RoutinePage, {
        host: host(),
        model: model({
          proposals: [
            proposal({ id: "p-stopped", state: "proposed", sessionId: "ses-stopped", title: "Relance arrêtée par le plan" }),
            proposal({ id: "p-failed", state: "failed", title: "Construction échouée", decidedAt: T.decided, sessionId: "ses-failed" }),
          ],
        }),
        onOpenSession: () => undefined,
      }),
    );
    // The one that waits again keeps both buttons, says why it came back, and names the session that stopped.
    expect(html).toContain("Proposée par l'agent");
    expect(html.match(/>Valider<\/button>/g)?.length).toBe(1);
    expect(html.match(/>Refuser<\/button>/g)?.length).toBe(2);
    expect(html).toContain("Le lancement de cette amélioration s'est arrêté avant son travail (limite du plan, réseau, sommeil du Mac ou arrêt).");
    expect(html).toContain("Elle attend une nouvelle décision.");
    // The one that failed is decided again: validated again, or refused.
    expect(html).toContain(
      '<button type="button" class="btn btn-sm btn-go" title="Relance la session qui construit cette amélioration, avec ses tests.">Valider de nouveau</button>'
    );
    expect(html).toContain("La session n'a pas construit cette amélioration. Tu peux la lancer de nouveau ou la refuser.");
    expect(html.match(/>Valider de nouveau<\/button>/g)?.length).toBe(1);
    // Both name the session that was to build them; the lines of the history name theirs too.
    const section = html.slice(html.indexOf("Améliorations proposées"));
    expect(section.match(/>Ouvrir la session<\/button>/g)?.length).toBe(2);
  });

  test("says when no improvement waits, and reads every word in English when the console does", () => {
    const bare = render("fr", createElement(RoutinePage, { host: host(), model: model({ proposals: [] }) }));
    expect(bare).toContain("Aucune amélioration en attente.");
    const html = render("en", createElement(RoutinePage, { host: host(), model: model() }));
    expect(html).toContain("Scheduled task · every day at 08:00 · Agent Claude · one session for every run");
    expect(html).toContain("<dt>Runs</dt><dd>5</dd>");
    expect(html).toContain("Up to date");
    expect(html).toContain(`<h2 class="report-opener">Page written ${routineWhen(T.lastEnd, "en")}</h2>`);
    expect(html).toContain(`Against the page before (${routineWhen(T.previousEnd, "en")})`);
    expect(html).toContain("History of the runs");
    expect(html).toContain("Proposed improvements");
    expect(html).toContain("Acceptance criteria");
    expect(html).toMatch(/>Validate<\/button>/);
    expect(html).toMatch(/>Refuse<\/button>/);
    expect(html).toContain("Show in Finder");
    expect(html).toContain("Open in the browser");
    expect(html).toContain(routineEntryReason(entries[2]!, "en"));
  });

  test("keeps its words plain: no pictograph, no em dash", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = render(lang, createElement(RoutinePage, { host: host(), model: model() }));
      expect(html).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{FE0F}]/u);
      expect(html).not.toContain(String.fromCharCode(0x2014));
    }
  });

  test("a run that waits for its page says when the task is woken, and offers to ask for the page now", () => {
    const waiting = entry({
      outcome: "pending",
      endedAt: at(-227),
      hasPage: false,
      headline: null,
      pending: { minutes: 45, note: "Collecte des nouveautés en cours" },
      wakeAt: T.wake,
    });
    const page = model({
      state: "pending",
      latest: waiting,
      current: null,
      changes: null,
      latestAnswer: "Je relance dans 45 minutes.",
      entries: [waiting, entries[1]!, entries[2]!],
    });
    const html = render("fr", createElement(RoutinePage, { host: host(), model: page }));
    expect(html).toContain("<span class=\"t-waiting\">Travail en arrière-plan</span>");
    expect(html).toContain(`Relance prévue ${routineWhen(T.wake, "fr")} · Collecte des nouveautés en cours`);
    expect(html).toContain("Je relance dans 45 minutes.");
    expect(html).toMatch(/<button type="button" class="btn btn-sm">Demander la page<\/button>/);
    // The button is off while the page is being asked for.
    const asking = render("fr", createElement(RoutinePage, { host: host({ asking: "run-3" }), model: page }));
    expect(asking).toMatch(/<button type="button" class="btn btn-sm" disabled="">Chargement<\/button>/);
    // A run whose wakes are spent says so, and still lets the page be asked for by hand.
    const spent = render(
      "fr",
      createElement(RoutinePage, {
        host: host(),
        model: { ...page, state: "unfinished", latest: { ...waiting, outcome: "unfinished", wakeAt: null, wakes: 6 } },
      })
    );
    expect(spent).toContain("Relances épuisées");
    expect(spent).toMatch(/>Demander la page<\/button>/);
    // A run that wrote its page is never asked for one.
    expect(render("fr", createElement(RoutinePage, { host: host(), model: model() }))).not.toContain("Demander la page");
  });

  test("a run picked in the history takes the place of the current page until the reader comes back", () => {
    const run = {
      entry: entries[1]!,
      reportHtml: "<h1>28 nouveautés du projet</h1>",
      recap: "",
      answer: null,
      links: null,
    };
    const html = render("fr", createElement(RoutinePage, { host: host({ pickedId: "run-2", run }), model: model() }));
    expect(html).toContain(`<h2 class="report-opener">Exécution ${routineWhen(T.previousLaunch, "fr")}</h2>`);
    expect(html).toMatch(/<iframe class="report-frame" title="Page de la tâche"/);
    expect(html).not.toContain("Page écrite");
    expect(html).not.toContain("Par rapport à la page précédente");
    expect(html).toContain('<li class="is-on"><button type="button" class="routine-row" aria-current="true"');
    expect(html).toMatch(/<button type="button" class="btn btn-sm">Revenir à la page actuelle<\/button>/);
    // While the page of the run is on its way, the run is named and the reader waits.
    const loading = render("en", createElement(RoutinePage, { host: host({ pickedId: "run-1", run: null }), model: model() }));
    expect(loading).toContain(`<h2 class="report-opener">Run ${routineWhen(T.missedLaunch, "en")}</h2>`);
    expect(loading).toContain(routineEntryReason(entries[2]!, "en"));
    expect(loading).toContain("Back to the current page");
  });

  test("says why the page could not be read again, under what was read", () => {
    const html = render("fr", createElement(RoutinePage, { host: host(), model: model(), error: "HTTP 503" }));
    expect(html).toContain("La page de la tâche n'a pas pu être lue. HTTP 503");
  });

  test("says under the page what the daemon read of its links, and nothing before a reading or without a link", () => {
    const dead = "https://example.org/notes/b?x=1&amp;y=2";
    const links = { checkedAt: T.lastEnd, dead: [dead], unread: 1, total: 3 };
    const html = render("fr", createElement(RoutinePage, { host: host(), model: model({ links }) }));
    const line = `<p class="routine-note">Liens vérifiés ${routineWhen(T.lastEnd, "fr")} : 1 sur 3 ne répond pas, il est marqué ; 1 ne peut pas être vérifié.</p>`;
    expect(html).toContain(line);
    // The line comes after the frame of the page, and before what changed since the page before.
    expect(html.indexOf(line)).toBeGreaterThan(html.indexOf('<iframe class="report-frame"'));
    expect(html.indexOf(line)).toBeLessThan(html.indexOf("Par rapport à la page précédente"));
    expect(render("en", createElement(RoutinePage, { host: host(), model: model({ links }) }))).toMatch(
      /<p class="routine-note">Links checked [^<]+: 1 of 3 does not answer, it is marked; 1 cannot be checked\.<\/p>/
    );
    // A page whose links all answered, and one not one of whose links could be read.
    const all = { checkedAt: T.lastEnd, dead: [], unread: 0, total: 3 };
    expect(render("fr", createElement(RoutinePage, { host: host(), model: model({ links: all }) }))).toContain(
      `<p class="routine-note">Liens vérifiés ${routineWhen(T.lastEnd, "fr")} : les 3 de cette page répondent.</p>`
    );
    const none = { checkedAt: T.lastEnd, dead: [], unread: 2, total: 2 };
    expect(render("fr", createElement(RoutinePage, { host: host(), model: model({ links: none }) }))).toContain(
      '<p class="routine-note">Liens de cette page non vérifiés : 2 ne peuvent pas être vérifiés.</p>'
    );
    // Before a reading, nothing is said.
    const unread = render("fr", createElement(RoutinePage, { host: host(), model: model({ links: { checkedAt: null, dead: [], unread: 3, total: 3 } }) }));
    expect(unread).not.toContain("Liens");
    // A run picked in the history carries the line of its own links.
    const run = { entry: entries[1]!, reportHtml: "<h1>28 nouveautés du projet</h1>", recap: "", answer: null, links };
    expect(render("fr", createElement(RoutinePage, { host: host({ pickedId: "run-2", run }), model: model() }))).toContain(line);
  });

  test("opens the session of a run of another session, never the one the page is read from, and names a typed order", () => {
    const other = entry({
      id: "run-other",
      manual: true,
      sessionId: "ses-other",
      launchedAt: T.typedLaunch,
      scheduledFor: T.typedLaunch,
      endedAt: T.typedEnd,
    });
    const html = render(
      "fr",
      createElement(RoutinePage, {
        host: host(),
        model: model({ entries: [entries[0]!, other, entries[1]!, entries[2]!] }),
        sessionId: "ses-job",
        onOpenSession: () => undefined,
      })
    );
    // The run of another session, and the proposal that names the session building it.
    expect(html.match(/>Ouvrir la session<\/button>/g)?.length).toBe(2);
    expect(html).toContain(`<span class="routine-when">${routineWhen(T.typedLaunch, "fr")}</span><span class="routine-outcome t-completed">À jour</span><span class="routine-when">Demande dans la session</span>`);
  });
});

describe("The report tab of the session of a scheduled task", () => {
  test("is the page of the task, and opens by itself though the session wrote no report", () => {
    const html = render(
      "fr",
      createElement(SessionPage, { ...sessionProps({ schedule, routine: host({ model: model() }) }), onBack: noop })
    );
    expect(html).toMatch(/aria-selected="true"[^>]*>Rapport<\/button>/);
    expect(html).toContain('class="report is-routine"');
    expect(html).toContain("<dt>Exécutions</dt><dd>5</dd>");
    expect(html).toContain("Améliorations proposées");
    // The sheet of the turn is not drawn beside it.
    expect(html).not.toContain("report-facts");
  });

  test("waits for the page of the task, and falls back to the report of the turn when the daemon answers none", () => {
    // Asked from the list of the tasks, the report tab opens at once and says that the page is on its way.
    const waiting = render(
      "fr",
      createElement(SessionPage, { ...sessionProps({ schedule, routine: host(), openOnReport: true }), onBack: noop })
    );
    expect(waiting).toMatch(/aria-selected="true"[^>]*>Rapport<\/button>/);
    expect(waiting).toContain('class="inspector-empty-note">Chargement</p>');
    const failed = render(
      "fr",
      createElement(SessionPage, {
        ...sessionProps({ schedule, routine: host({ error: "Schedule not found." }) }),
        onBack: noop,
      })
    );
    expect(failed).not.toContain("is-routine");
  });

  test("stays the report of the turn for a session that no task leads to, or when no page is given", () => {
    // A session with a task but no routine host keeps its report sheet, as before the page of a task.
    const withoutHost = render("fr", createElement(SessionPage, { ...sessionProps({ schedule }), onBack: noop }));
    expect(withoutHost).not.toContain("is-routine");
    expect(withoutHost).toContain("Aucun message");
  });

  test("is drawn too when the history of the task asked for the run of a launch", () => {
    const html = render(
      "fr",
      createElement(SessionPage, {
        ...sessionProps({ schedule, reportAt: T.previousLaunch, routine: host({ model: model() }) }),
        onBack: noop,
      })
    );
    expect(html).toContain('class="report is-routine"');
  });
});

describe("The page of a task from the list of the tasks", () => {
  const run = {
    id: "run-1",
    scheduleId: "sch-job",
    scheduledFor: T.lastScheduled,
    sessionId: "ses-job",
    status: "completed" as const,
    error: null,
    createdAt: T.lastLaunch,
  };

  test("each task has a button Page, on when a session of the task can open", () => {
    const html = render(
      "fr",
      createElement(SchedulesPanel, {
        schedules: [
          schedule,
          { ...schedule, id: "sch-new", title: "Jamais lancée", sessionId: null, lastSessionId: null, lastRunAt: null, runCount: 0 },
        ],
        projects: [],
        defaultAgent: "claude",
        onChanged: async () => undefined,
        onError: () => undefined,
        onOpenPage: () => undefined,
      })
    );
    expect(html).toMatch(/<div class="sched-actions"><button type="button" class="mini-btn">Page<\/button>/);
    expect(html).toMatch(/<div class="sched-actions"><button type="button" class="mini-btn" disabled=""[^>]*>Page<\/button>/);
    // Without a way to open a page, the button is not drawn.
    const bare = render(
      "fr",
      createElement(SchedulesPanel, {
        schedules: [schedule],
        projects: [],
        defaultAgent: "claude",
        onChanged: async () => undefined,
        onError: () => undefined,
      })
    );
    expect(bare).not.toContain(">Page</button>");
  });

  test("a run of the history still opens the page of its session", () => {
    const line = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(ScheduleRunLine, { run, onOpenSession: () => undefined }))
    );
    expect(line).toMatch(/<button[^>]*>Ouvrir<\/button>/);
  });
});

describe("The task whose page a session shows", () => {
  // Two tasks that reuse one session, as a planning made from the same session page can leave them.
  const morning = { ...schedule, id: "sch-mail", title: "Résumé des mails du matin" };
  const watch = { ...schedule, id: "sch-watch", title: "Veille des nouveautés", sessionId: null, lastSessionId: "ses-job" };
  const elsewhere = { ...schedule, id: "sch-other", title: "Rapport du lundi", sessionId: "ses-other", lastSessionId: null };

  test("is the one asked from the panel when several tasks lead to the open session", () => {
    const found = scheduleOfSession([morning, watch, elsewhere], "ses-job", "sch-watch");
    expect(found?.id).toBe("sch-watch");
    expect(scheduleOfSession([morning, watch, elsewhere], "ses-job", "sch-mail")?.id).toBe("sch-mail");
  });

  test("falls back to the first task that leads there, and never to one that does not", () => {
    expect(scheduleOfSession([morning, watch, elsewhere], "ses-job", null)?.id).toBe("sch-mail");
    // A task asked for, then another session opened: it is not chosen for that session.
    expect(scheduleOfSession([morning, watch, elsewhere], "ses-job", "sch-other")?.id).toBe("sch-mail");
    expect(scheduleOfSession([morning, watch, elsewhere], "ses-other", "sch-mail")?.id).toBe("sch-other");
  });

  test("is none when no task leads to the session, or when the asked task is gone", () => {
    expect(scheduleOfSession([morning, elsewhere], "ses-unknown", "sch-mail")).toBeNull();
    expect(scheduleOfSession([], "ses-job", "sch-mail")).toBeNull();
  });
});
