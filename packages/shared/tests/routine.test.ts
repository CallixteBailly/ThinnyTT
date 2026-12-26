import { describe, expect, test } from "bun:test";
// The words of the page read the local clock: the hour they name is read in one time zone.
process.env.TZ = "Europe/Paris";
import {
  REPORT_VOCABULARY,
  ROUTINE_LIMITS,
  ROUTINE_PAGE_STYLE,
  ROUTINE_WORDS,
  buildRoutineEntryPageHtml,
  buildRoutinePageHtml,
  cleanRoutineText,
  foldRoutineTitle,
  markRoutineLinks,
  pageLineChanges,
  parsePendingBlock,
  parseRoutineProposals,
  routineEntryOutcome,
  routineEntryOfTurn,
  routineEntryReason,
  routineHead,
  routineHeadline,
  routineLinksLine,
  routineLinksOf,
  routinePatchOf,
  routinePatchWords,
  routineProposalOrder,
  routineRefusal,
  routineRhythm,
  routineWhen,
  sanitizeReportHtml,
  sortedRoutineProposals,
  splitClosingBlocks,
  splitTaskOutput,
  type RoutineEntry,
  type RoutineLang,
  type RoutineLinkCheck,
  type RoutineOutcome,
  type RoutinePageModel,
  type RoutineProposal,
  type RoutineRefusal,
  type ScheduleRecord,
  type ScheduleRun,
} from "../src/index";

const NOW = Date.parse("2026-12-25T20:00:00.000Z");

function schedule(overrides: Partial<ScheduleRecord> = {}): ScheduleRecord {
  return {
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
    lastRunAt: "2026-12-25T07:00:17.844Z",
    nextRunAt: "2026-12-26T07:00:00.000Z",
    runCount: 5,
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-25T07:00:17.844Z",
    ...overrides,
  };
}

function run(overrides: Partial<ScheduleRun> = {}): ScheduleRun {
  return {
    id: "run-1",
    scheduleId: "sch-job",
    scheduledFor: "2026-12-25T07:00:00.000Z",
    sessionId: "ses-job",
    status: "completed",
    error: null,
    createdAt: "2026-12-25T07:00:17.844Z",
    ...overrides,
  };
}

function entry(overrides: Partial<RoutineEntry> = {}): RoutineEntry {
  return {
    id: "run-1",
    launchedAt: "2026-12-25T07:00:17.844Z",
    scheduledFor: "2026-12-25T07:00:00.000Z",
    manual: false,
    endedAt: "2026-12-25T07:27:04.000Z",
    outcome: "done",
    error: null,
    cause: null as RoutineEntry["cause"],
    sessionId: "ses-job",
    hasPage: true,
    headline: "30 nouveautés du projet",
    pending: null,
    wakeAt: null,
    wakes: 0,
    ...overrides,
  };
}

function proposal(overrides: Partial<RoutineProposal> = {}): RoutineProposal {
  return {
    id: "prop-1",
    scheduleId: "sch-job",
    source: "agent",
    runId: "run-1",
    title: "Corriger les titres de zone du rapport",
    why: "Le rapport du 25 déc. affiche undefined à la place du nom de chaque zone.",
    order: "Dans veille.mjs, corrige le nom des zones.",
    acceptance: ["Chaque zone porte son nom", "Les tableaux listent les nouveautés"],
    verifyCommand: "node --test",
    patch: null,
    state: "proposed",
    sessionId: null,
    createdAt: "2026-12-25T07:27:04.000Z",
    decidedAt: null,
    ...overrides,
  };
}

const PAGE =
  '<h1>30 nouveautés du projet</h1><p class="r-lead">Collecte du jour.</p><table><tr><th>Nouveauté</th></tr><tr><td>Version 1.4</td></tr></table>';

function model(overrides: Partial<RoutinePageModel> = {}): RoutinePageModel {
  return {
    schedule: schedule(),
    file: { path: "/tmp/routines/sch-job/index.html", written: true },
    updatedAt: "2026-12-25T07:27:05.000Z",
    state: "done",
    latest: entry(),
    counts: { runs: 1, pages: 1, failed: 0, missed: 0, skipped: 0 },
    current: {
      runId: "run-1",
      at: "2026-12-25T07:27:04.000Z",
      reportHtml: PAGE,
      recap: "",
      headline: "30 nouveautés du projet",
    },
    links: null,
    changes: null,
    latestAnswer: null,
    entries: [entry()],
    proposals: [],
    truncated: false,
    ...overrides,
  };
}

describe("The closing blocks of an answer", () => {
  test("the five kinds are read apart, each once at the most", () => {
    const answer = [
      "```report",
      "<h1>Page</h1>",
      "```",
      "```recap",
      "- Fait.",
      "```",
      "```pending",
      "45",
      "```",
      "```proposals",
      '[{"title":"Une"}]',
      "```",
      "```proposals",
      '[{"title":"Deux"}]',
      "```",
      "Détail.",
    ].join("\n");
    const output = splitClosingBlocks(answer);
    expect(output.report).toBe("<h1>Page</h1>");
    expect(output.recap).toBe("- Fait.");
    expect(output.pending).toBe("45");
    expect(output.proposals).toBe('[{"title":"Une"}]');
    expect(output.details).toBe("Détail.");
    expect(output.headline).toBe("Fait.");
  });

  test("a block that never closes is left in the text, and a report left open does not swallow what follows", () => {
    const output = splitClosingBlocks("Avant\n```pending\n40");
    expect(output.pending).toBeNull();
    expect(output.details).toBe("Avant\n```pending\n40");
    const open = splitClosingBlocks("```report\n<h1>Page</h1>\n```recap\n- Fait.\n```");
    expect(open.report).toBe("<h1>Page</h1>");
    expect(open.recap).toBe("- Fait.");
  });

  test("the French names are read, and the reader of a report keeps its four fields", () => {
    const output = splitClosingBlocks("```rapport\n<p>Un</p>\n```\n```propositions\n[{\"title\":\"Une\"}]\n```");
    expect(output.report).toBe("<p>Un</p>");
    expect(output.proposals).toBe('[{"title":"Une"}]');
    expect(splitTaskOutput("Texte simple")).toEqual({ report: null, recap: null, headline: null, details: "Texte simple" });
  });

  test("a fence of another language is plain text", () => {
    const output = splitClosingBlocks("```json\n{\"a\":1}\n```");
    expect(output.proposals).toBeNull();
    expect(output.details).toBe("```json\n{\"a\":1}\n```");
  });
});

describe("How a run of a scheduled task reads", () => {
  const outcomes: Array<[string, Partial<ScheduleRun>, string | null, RoutineOutcome]> = [
    ["a missed occurrence", { status: "skipped", reason: "missed", sessionId: null }, null, "missed"],
    ["a run passed on", { status: "skipped", sessionId: null }, null, "skipped"],
    ["a delivery that failed", { status: "failed", sessionId: null }, null, "failed"],
    ["a turn that ended on work left running", { end: "pending" }, "idle", "pending"],
    ["a turn whose wakes ran out", { end: "unfinished" }, "idle", "unfinished"],
    ["a turn that wrote nothing", { end: "silent" }, "completed", "silent"],
    ["a failed turn", { end: "failed" }, "error", "failed"],
    ["a cut turn", { end: "cancelled" }, "idle", "cancelled"],
    ["a page written", { end: "done" }, "completed", "done"],
    ["the page of the run before", { end: "done", unchanged: true }, "completed", "unchanged"],
    ["a turn at work", {}, "running", "running"],
    ["a turn that waits", {}, "waiting_approval", "waiting"],
    ["a session in error ThinnyTT did not see end", {}, "error", "failed"],
    ["a turn that ended while ThinnyTT was gone", {}, "idle", "silent"],
    ["a session that is gone", {}, null, "silent"],
  ];
  for (const [name, patch, status, expected] of outcomes) {
    test(`${name} reads ${expected}`, () => {
      expect(routineEntryOutcome(run(patch), status === null ? null : { status })).toBe(expected);
    });
  }

  test("the headline is the title of the page, else the point of the recap, else the first words", () => {
    expect(routineHeadline("<h1>Un titre</h1>", null, null)).toBe("Un titre");
    expect(routineHeadline(null, "- **Point** du résumé.\n- Reste.", null)).toBe("**Point** du résumé.");
    expect(routineHeadline(null, null, "  Premiers   mots\n de la réponse.")).toBe("Premiers mots de la réponse.");
    expect(routineHeadline(null, null, null)).toBeNull();
  });

  test("why a run did not go as planned is said in the language of the reader, cause first", () => {
    const missed = entry({
      outcome: "missed",
      error: "Missed while the Mac was closed on its battery: planned for 2026-12-24T07:00:00.000Z.",
      scheduledFor: "2026-12-24T07:00:00.000Z",
    });
    expect(routineEntryReason(missed, "fr", NOW)).toBe(
      "Manquée pendant que le Mac était fermé sur sa batterie (prévue hier à 08:00)."
    );
    expect(
      routineEntryReason({ ...missed, error: "Missed while ThinnyTT was closed: planned for 2026-12-20T07:00:00.000Z." }, "en", NOW)
    ).toBe("Missed while ThinnyTT was closed (planned for 20 Dec 2026 at 08:00).");
    expect(routineEntryReason({ ...missed, error: "Missed while the Mac was waking up for a moment at a time: planned for X." }, "fr", NOW)).toContain(
      "se réveillait par instants"
    );
    const skipped = entry({ outcome: "skipped", error: "The session of the task is still working on its previous order." });
    expect(routineEntryReason(skipped, "fr", NOW)).toBe("Passée : la session de la tâche travaillait encore sur l'ordre précédent.");
    expect(routineEntryReason({ ...skipped, error: "A rule of the owner refused it." }, "fr", NOW)).toBe("A rule of the owner refused it.");
    const failed = entry({ outcome: "failed", error: "Error: stream stalled", cause: { kind: "network", resetAt: null } });
    // The cause is said in the language of the reader; the words of the failure follow.
    expect(routineEntryReason(failed, "fr", NOW)).toBe("Le réseau est tombé pendant le travail. Error: stream stalled");
    expect(routineEntryReason({ ...failed, cause: null }, "en", NOW)).toBe("Error: stream stalled");
    expect(
      routineEntryReason(
        { ...failed, cause: { kind: "quota", resetAt: NOW + 3_600_000 } },
        "fr",
        NOW
      )
    ).toBe(`La limite du plan a été atteinte (elle revient à ${new Date(NOW + 3_600_000).getHours()}:00). Error: stream stalled`);
    expect(routineEntryReason({ ...failed, cause: { kind: "quota", resetAt: NOW - 1 } }, "fr", NOW)).toBe(
      "La limite du plan a été atteinte. Error: stream stalled"
    );
    // The words of the failure are not said twice.
    expect(
      routineEntryReason(entry({ outcome: "failed", error: "Le réseau est tombé pendant le travail.", cause: { kind: "network", resetAt: null } }), "fr", NOW)
    ).toBe("Le réseau est tombé pendant le travail.");
    expect(routineEntryReason(entry({ outcome: "failed", error: "The folder of the task no longer exists." }), "en", NOW)).toBe(
      "The folder of the task no longer exists."
    );
    expect(routineEntryReason(entry(), "fr", NOW)).toBeNull();
  });
});

describe("The pending block of an agent", () => {
  test("the first number is the wait in minutes", () => {
    expect(parsePendingBlock("La collecte dure 45 minutes.")).toEqual({ minutes: 45, note: "La collecte dure 45 minutes." });
    // A number that opens the block is the wait itself: the note says the rest.
    expect(parsePendingBlock("45 collecte des nouveautés en cours")).toEqual({ minutes: 45, note: "collecte des nouveautés en cours" });
    expect(parsePendingBlock("90 minutes : la collecte tourne encore")).toEqual({ minutes: 90, note: "la collecte tourne encore" });
    expect(parsePendingBlock("2 heures de build")).toEqual({ minutes: 120, note: "de build" });
  });
  test("a wait is bounded, and a block without a number takes the default wait", () => {
    expect(parsePendingBlock("3000")?.minutes).toBe(ROUTINE_LIMITS.pendingMaxMinutes);
    expect(parsePendingBlock("0")?.minutes).toBe(ROUTINE_LIMITS.wakeMinMinutes);
    expect(parsePendingBlock("Le travail tourne encore.")?.minutes).toBe(ROUTINE_LIMITS.blindWakeMinutes);
  });
  test("an empty block says nothing, and an em dash becomes a hyphen", () => {
    expect(parsePendingBlock("  \n ")).toBeNull();
    expect(parsePendingBlock("Collecte \u2014 en cours 20")?.note).toBe("Collecte - en cours 20");
  });
});

describe("The proposals an agent writes", () => {
  test("a JSON list is read, and each text is cleaned and cut", () => {
    const drafts = parseRoutineProposals(
      JSON.stringify([
        {
          title: "Corriger les titres de zone \u2728",
          why: "Le rapport affiche undefined \u2014 par zone.",
          order: "Corrige veille.mjs.",
          acceptance: ["Chaque zone porte son nom", "", 42],
          verify: "node --test",
          patch: { timing: { kind: "weekly", weekdays: [1, 5], time: "09:00" }, prompt: "ignoré" },
        },
      ])
    );
    expect(drafts).toEqual([
      {
        title: "Corriger les titres de zone",
        why: "Le rapport affiche undefined - par zone.",
        order: "Corrige veille.mjs.",
        acceptance: ["Chaque zone porte son nom"],
        verifyCommand: "node --test",
        patch: { timing: { kind: "weekly", weekdays: [1, 5], time: "09:00" } },
      },
    ]);
  });

  test("an object holding the list, a JSON object on each line, and labelled lines are read alike", () => {
    const expected = "Corriger les titres de zone du rapport";
    expect(
      parseRoutineProposals('{"proposals":[{"title":"Corriger les titres de zone du rapport","order":"Fais."}]}')[0]?.title
    ).toBe(expected);
    expect(
      parseRoutineProposals('{"title":"Corriger les titres de zone du rapport","order":"Fais."}\n{"title":"Autre","patch":{"enabled":false}}')
    ).toHaveLength(2);
    const labelled = parseRoutineProposals(
      [
        "- Title: Corriger les titres de zone du rapport",
        "Why: Les zones affichent undefined.",
        "Order: Corrige le script.",
        "",
        "- Titre : Ajouter le source",
        "Ordre : Ajoute une colonne.",
      ].join("\n")
    );
    expect(labelled.map((draft) => draft.title)).toEqual([expected, "Ajouter le source"]);
    expect(labelled[0]?.why).toBe("Les zones affichent undefined.");
    expect(labelled[1]?.order).toBe("Ajoute une colonne.");
  });

  test("a proposal without a title, or with neither an order nor a change, is dropped, and five are kept at the most", () => {
    const items = [
      { why: "Sans titre", order: "Fais." },
      { title: "Rien à faire" },
      { title: "Change seulement la tâche", patch: { onlyWhenChanged: true } },
      ...["a", "b", "c", "d", "e", "f"].map((letter) => ({ title: `Proposition ${letter}`, order: letter })),
    ];
    const drafts = parseRoutineProposals(JSON.stringify(items));
    expect(drafts).toHaveLength(ROUTINE_LIMITS.proposalsPerAnswer);
    expect(drafts[0]).toMatchObject({ title: "Change seulement la tâche", order: "", patch: { onlyWhenChanged: true } });
    expect(drafts.map((draft) => draft.title)).not.toContain("Proposition f");
  });

  test("a command is one plain line: one that reads a variable or escapes a quote is not kept", () => {
    expect(parseRoutineProposals('[{"title":"A","order":"Fais.","verify":"bun test"}]')[0]?.verifyCommand).toBe("bun test");
    expect(parseRoutineProposals('[{"title":"A","order":"Fais.","verify":"npm t && rm -rf $HOME"}]')[0]?.verifyCommand).toBeNull();
    expect(parseRoutineProposals('[{"title":"A","order":"Fais.","verify":"echo \\"x\\""}]')[0]?.verifyCommand).toBeNull();
  });

  test("a change to the task is read field by field", () => {
    expect(routinePatchOf({ timing: "daily", onlyWhenChanged: "yes", enabled: true })).toEqual({ enabled: true });
    expect(routinePatchOf({ timing: { kind: "weekly", weekdays: [9], time: "08:00" } })).toBeNull();
    expect(routinePatchOf({ timing: { kind: "every", everyMinutes: 0 } })).toBeNull();
    expect(routinePatchOf({ timing: { kind: "daily", time: "25:00" } })).toBeNull();
    expect(routinePatchOf({ timing: { kind: "daily", time: "08:30" } })).toEqual({ timing: { kind: "daily", time: "08:30" } });
    expect(routinePatchOf("daily")).toBeNull();
  });

  test("titles fold to the same words, so a proposal is not made twice", () => {
    expect(foldRoutineTitle("Corriger  les titres de zone !")).toBe("corriger les titres de zone");
    expect(foldRoutineTitle("Corriger Les Titres De Zone !")).toBe("corriger les titres de zone");
    expect(cleanRoutineText("  Un\u00a0texte\n  sur   deux lignes ", 200)).toBe("Un texte sur deux lignes");
  });
});

describe("What changed between two pages", () => {
  const before = sanitizeReportHtml(
    "<table><tr><td>Nouveauté A</td></tr><tr><td>Nouveauté B</td></tr><tr><td>Nouveauté C</td></tr></table><p>Total : 3</p>"
  );
  const after = sanitizeReportHtml(
    "<table><tr><td>Nouveauté A</td></tr><tr><td>Nouveauté C</td></tr><tr><td>Nouveauté D</td></tr></table><p>Total : 3</p>"
  );

  test("the lines added and the lines dropped are read apart", () => {
    expect(pageLineChanges(before, after)).toEqual({ added: ["Nouveauté D"], removed: ["Nouveauté B"] });
    expect(pageLineChanges(before, before)).toEqual({ added: [], removed: [] });
  });

  test("a first page adds everything, an emptied one drops everything, and the lists are bounded", () => {
    expect(pageLineChanges("", after)).toEqual({ added: ["Nouveauté A", "Nouveauté C", "Nouveauté D", "Total : 3"], removed: [] });
    expect(pageLineChanges(before, "").removed).toEqual(["Nouveauté A", "Nouveauté B", "Nouveauté C", "Total : 3"]);
    const many = sanitizeReportHtml(Array.from({ length: 100 }, (_, index) => `<p>Ligne ${index}</p>`).join(""));
    expect(pageLineChanges("", many).added).toHaveLength(ROUTINE_LIMITS.changeLines);
  });

  test("a line that repeats is counted as many times as it was added", () => {
    const twice = sanitizeReportHtml("<p>Nouveauté A</p><p>Nouveauté A</p>");
    const thrice = sanitizeReportHtml("<p>Nouveauté A</p><p>Nouveauté A</p><p>Nouveauté A</p>");
    expect(pageLineChanges(twice, thrice)).toEqual({ added: ["Nouveauté A"], removed: [] });
  });
});

describe("The words of the page", () => {
  test("both languages name every outcome, every state, every proposal state and every source", () => {
    const langs: RoutineLang[] = ["fr", "en"];
    for (const lang of langs) {
      const words = ROUTINE_WORDS[lang];
      expect(Object.keys(words.outcome).sort()).toEqual(Object.keys(ROUTINE_WORDS.fr.outcome).sort());
      expect(Object.keys(words.state).sort()).toEqual([...Object.keys(ROUTINE_WORDS.fr.outcome), "never"].sort());
      expect(Object.keys(words.proposalState).sort()).toEqual(["accepted", "done", "failed", "proposed", "refused"]);
      expect(Object.keys(words.source).sort()).toEqual(["agent", "daemon"]);
      expect(Object.keys(words).sort()).toEqual(Object.keys(ROUTINE_WORDS.fr).sort());
    }
  });

  test("no word carries an em dash", () => {
    expect(JSON.stringify(ROUTINE_WORDS).includes("\u2014")).toBe(false);
  });

  test("the rhythm of each kind of task is written in words", () => {
    expect(routineRhythm({ kind: "daily", time: "08:00" }, "fr")).toBe("chaque jour à 08:00");
    expect(routineRhythm({ kind: "daily", time: "08:00" }, "en")).toBe("every day at 08:00");
    expect(routineRhythm({ kind: "every", everyMinutes: 15 }, "fr")).toBe("toutes les 15 minutes");
    expect(routineRhythm({ kind: "every", everyMinutes: 60 }, "fr")).toBe("toutes les heures");
    expect(routineRhythm({ kind: "every", everyMinutes: 1440 }, "en")).toBe("every day");
    expect(routineRhythm({ kind: "every", everyMinutes: 1 }, "en")).toBe("every minute");
    expect(routineRhythm({ kind: "weekly", weekdays: [5, 1], time: "09:00" }, "fr")).toBe("le Lundi et le Vendredi à 09:00");
    expect(routineRhythm({ kind: "weekly", weekdays: [1, 2, 3], time: "09:00" }, "en")).toBe(
      "on Monday, Tuesday and Wednesday at 09:00"
    );
    expect(routineRhythm({ kind: "weekly", weekdays: [7], time: "10:30" }, "en")).toBe("every Sunday at 10:30");
    expect(routineRhythm({ kind: "once", at: "2026-12-26T09:30:00.000Z" }, "en")).toBe("once, on 26 Dec 2026 at 10:30");
  });

  test("when something happened reads today, yesterday, or the day; a date that cannot be read gives a dash", () => {
    expect(routineWhen("2026-12-25T20:10:00.000Z", "fr", NOW)).toBe("aujourd'hui à 21:10");
    expect(routineWhen("2026-12-24T20:10:00.000Z", "fr", NOW)).toBe("hier à 21:10");
    expect(routineWhen("2026-12-26T08:00:00.000Z", "en", NOW)).toBe("tomorrow at 09:00");
    expect(routineWhen("2026-12-20T09:05:00.000Z", "en", NOW)).toBe("20 Dec 2026 at 10:05");
    expect(routineWhen("2026-12-20T09:05:00.000Z", "fr", NOW)).toBe("le 20 déc. 2026 à 10:05");
    expect(routineWhen(null, "fr", NOW)).toBe("-");
    expect(routineWhen("pas une date", "fr", NOW)).toBe("-");
  });

  test("a change to the task is said in words", () => {
    expect(routinePatchWords({ timing: { kind: "daily", time: "09:30" }, onlyWhenChanged: true }, "fr")).toEqual([
      "nouveau rythme : chaque jour à 09:30",
      "ne l'exécuter que si son résultat change",
    ]);
    expect(routinePatchWords({ enabled: false }, "en")).toEqual(["pause the task"]);
  });

  test("the order of an improvement carries the improvement, its criteria, the tests and the limit", () => {
    const order = routineProposalOrder(proposal(), "fr");
    expect(order).toContain(proposal().why);
    expect(order).toContain(proposal().order);
    expect(order).toContain("1. Chaque zone porte son nom");
    expect(order).toContain("2. Les tableaux listent les nouveautés");
    expect(order).toContain("tests");
    expect(order).toContain("Ne modifie rien en dehors");
    expect(routineProposalOrder(proposal({ acceptance: [] }), "en")).not.toContain("Acceptance criteria");
    expect(routineProposalOrder(proposal(), "en")).toContain("Acceptance criteria");
    expect(routineProposalOrder(proposal(), "en")).not.toContain("Crit\u00e8res");
  });

  test("the proposals that wait come first, then what was decided, newest first", () => {
    const sorted = sortedRoutineProposals([
      proposal({ id: "done", state: "done", createdAt: "2026-12-24T10:00:00.000Z" }),
      proposal({ id: "refused", state: "refused" }),
      proposal({ id: "new", state: "proposed", createdAt: "2026-12-25T09:00:00.000Z" }),
      proposal({ id: "old", state: "proposed", createdAt: "2026-12-25T08:00:00.000Z" }),
      proposal({ id: "accepted", state: "accepted" }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["new", "old", "accepted", "done", "refused"]);
  });
});

describe("The page of a routine on the disk", () => {
  test("the head says the task, its state, when it runs next, and the figures of its model", () => {
    const page = model({
      counts: { runs: 4, pages: 2, failed: 1, missed: 1, skipped: 0 },
      entries: [
        entry(),
        entry({
          id: "run-2",
          launchedAt: "2026-12-24T07:00:17.844Z",
          endedAt: null,
          outcome: "missed",
          error: "Missed while ThinnyTT was closed.",
          hasPage: false,
          headline: null,
          sessionId: null,
        }),
        entry({ id: "run-3", launchedAt: "2026-12-23T07:00:17.844Z", outcome: "failed", error: "Error: stream stalled", hasPage: false }),
        entry({ id: "run-4", launchedAt: "2026-12-22T07:00:17.844Z", hasPage: true, headline: "24 nouveautés" }),
      ],
    });
    const html = buildRoutinePageHtml({ model: page, lang: "fr", agentName: "Claude Code", now: NOW });
    expect(html).toContain("<h1>Veille du matin</h1>");
    expect(html).toContain(
      "Tâche planifiée · chaque jour à 08:00 · Agent Claude Code · une seule session pour toutes les exécutions"
    );
    expect(html).toContain("À jour");
    expect(html).toContain("Dernière exécution : aujourd'hui à 08:00");
    expect(html).toContain("Prochaine exécution : demain");
    // The figures are those of the model, read from the same names.
    const figures = routineHead({ model: page, lang: "fr", now: NOW }).figures;
    expect(figures.map((figure) => [figure.label, figure.value])).toEqual([
      ["Exécutions", "4"],
      ["Pages écrites", "2"],
      ["Échecs", "1"],
      ["Manquées", "1"],
    ]);
    for (const figure of figures) {
      expect(html).toContain(`<dt>${figure.label}</dt><dd>${figure.value}</dd>`);
    }
    // Every run of the history is there, with its outcome and a link to its own page when it wrote one.
    expect(html).toMatch(/<li><span class="rt-mark/g);
    expect(html.match(/<li><span class="rt-mark/g)).toHaveLength(4);
    // A row has four parts: its mark, when, its outcome, then the line of the run, which takes the rest.
    expect(html).toContain(
      `<span class="rt-outcome is-done">À jour</span><span class="rt-line"><a href="runs/run-1.html">30 nouveautés du projet</a></span></li>`
    );
    expect(html).toMatch(/<span class="rt-line">/);
    expect(html).toContain('<a href="runs/run-1.html">30 nouveautés du projet</a>');
    expect(html).toContain('<a href="runs/run-4.html">24 nouveautés</a>');
    expect(html).toContain("Manquée");
    expect(html).toContain("Échec");
    expect(html).toContain("Error: stream stalled");
    expect(html).toContain(PAGE);
    expect(html).not.toContain("<script");
  });

  test("the figures say when the history they read was cut", () => {
    const page = model({ truncated: true, counts: { runs: 20, pages: 12, failed: 2, missed: 1, skipped: 5 } });
    const figures = routineHead({ model: page, lang: "fr", now: NOW }).figures;
    expect(figures[1]?.label).toBe("Pages écrites (sur les 20 dernières)");
    expect(figures[0]?.label).toBe("Exécutions (sur les 20 dernières)");
    expect(routineHead({ model: page, lang: "en", now: NOW }).figures[2]?.label).toBe("Failed (of the last 20)");
  });

  test("a task that never ran says so, and a task out of runs says why", () => {
    const empty = model({
      latest: null,
      current: null,
      entries: [],
      state: "never",
      counts: { runs: 0, pages: 0, failed: 0, missed: 0, skipped: 0 },
    });
    empty.schedule = schedule({ lastRunAt: null, runCount: 0 });
    const html = buildRoutinePageHtml({ model: empty, lang: "fr", now: NOW });
    expect(html).toContain("Pas encore exécutée");
    expect(html).toContain("Aucune amélioration en attente.");
    expect(html).not.toContain("<h2>Page écrite");
    expect(html).toContain("<dt>Exécutions</dt><dd>0</dd>");
    const once = model({
      schedule: schedule({ timing: { kind: "once", at: "2026-12-25T07:00:00.000Z" }, nextRunAt: null, enabled: false }),
    });
    expect(routineHead({ model: once, lang: "fr", now: NOW }).nextRun).toBe("Exécutée une seule fois, comme demandé");
    const paused = model({ schedule: schedule({ nextRunAt: null, enabled: false }) });
    expect(routineHead({ model: paused, lang: "en", now: NOW }).nextRun).toBe("Paused");
  });

  test("what changed since the page before is listed, or its absence is said", () => {
    const changed = model({
      changes: { previousRunId: "run-0", previousAt: "2026-12-24T07:20:00.000Z", added: ["Nouveauté C"], removed: ["Nouveauté B"] },
      entries: [entry(), entry({ id: "run-0", launchedAt: "2026-12-24T07:00:00.000Z", endedAt: "2026-12-24T07:20:00.000Z" })],
    });
    const html = buildRoutinePageHtml({ model: changed, lang: "fr", now: NOW });
    expect(html).toContain("Par rapport à la page précédente (hier à 08:20)");
    expect(html).toContain("1 lignes ajoutées, 1 lignes retirées");
    expect(html).toContain("<li>Nouveauté C</li>");
    expect(html).toContain('<li class="is-removed">Nouveauté B</li>');
    const same = model({
      changes: { previousRunId: "run-0", previousAt: "2026-12-24T07:20:00.000Z", added: [], removed: [] },
      latest: entry({ outcome: "unchanged" }),
      state: "unchanged",
    });
    expect(buildRoutinePageHtml({ model: same, lang: "fr", now: NOW })).toContain(
      "La page de cette exécution recopie celle de la précédente."
    );
  });

  test("a run that left work running says when the routine is woken", () => {
    const pending = { minutes: 45, note: "Collecte en cours" };
    const waiting = entry({ outcome: "pending", hasPage: false, headline: "La collecte est lancée", pending, wakeAt: "2026-12-25T07:46:36.000Z" });
    const html = buildRoutinePageHtml({
      model: model({ latest: waiting, state: "pending", current: null, entries: [waiting], latestAnswer: "La collecte est lancée. J'attends la fin du run." }),
      lang: "fr",
      now: Date.parse("2026-12-25T07:30:00.000Z"),
    });
    expect(html).toContain("Travail en arrière-plan");
    expect(html).toContain("Relance prévue aujourd'hui à 08:46 · Collecte en cours");
    expect(html).toContain("J'attends la fin du run.");
    expect(html).toContain("<h2>Historique des exécutions</h2>");
    expect(html).not.toContain("<h2>Page écrite");
  });

  test("the proposals are listed with what validating them does, and a text is escaped", () => {
    const page = model({
      schedule: schedule({ title: "Veille <script>alert(1)</script>" }),
      proposals: [
        proposal({ title: "Ajouter le <source>", why: "Aucune nouveauté <b>ne</b> le donne.", order: "Ajoute une colonne." }),
        proposal({ id: "prop-2", state: "done", decidedAt: "2026-12-25T10:00:00.000Z", sessionId: "ses-build", patch: { onlyWhenChanged: true }, order: "" }),
        proposal({ id: "prop-3", state: "refused", title: "Refusée avant", decidedAt: "2026-12-24T10:00:00.000Z" }),
      ],
    });
    const html = buildRoutinePageHtml({ model: page, lang: "fr", now: NOW });
    expect(html).toContain("<h1>Veille &lt;script&gt;alert(1)&lt;/script&gt;</h1>");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("<h3>Ajouter le &lt;source&gt;</h3>");
    expect(html).toContain("Aucune nouveauté &lt;b&gt;ne&lt;/b&gt; le donne.");
    expect(html).toContain("<li>Chaque zone porte son nom</li>");
    expect(html).toContain("<pre>node --test</pre>");
    expect(html).toContain("ne l'exécuter que si son résultat change");
    expect(html).toContain("Décidée aujourd'hui à 11:00");
    expect(html).not.toContain("ses-build");
    expect(html).toContain("Une proposition se valide ou se refuse dans ThinnyTT");
    // Those that wait come before those that were decided, and a done one before a refused one.
    expect(html.indexOf("Ajouter le &lt;source&gt;")).toBeLessThan(html.indexOf("Refusée avant"));
    expect(html.indexOf("Corriger les titres de zone du rapport")).toBeGreaterThan(html.indexOf("Ajouter le &lt;source&gt;"));
    expect(html.indexOf("Corriger les titres de zone du rapport")).toBeLessThan(html.indexOf("Refusée avant"));
  });

  test("a build stopped from outside waits again and says why; one that failed says it is decided again", () => {
    const page = model({
      proposals: [
        proposal({ id: "prop-stopped", state: "proposed", sessionId: "ses-stopped", title: "Relance arrêtée par le plan" }),
        proposal({
          id: "prop-failed",
          state: "failed",
          title: "Construction échouée",
          decidedAt: "2026-12-25T10:00:00.000Z",
          sessionId: "ses-failed",
        }),
      ],
    });
    const html = buildRoutinePageHtml({ model: page, lang: "fr", now: NOW });
    expect(html).toContain("Le lancement de cette amélioration s'est arrêté avant son travail (limite du plan, réseau, sommeil du Mac ou arrêt).");
    expect(html).toContain("Elle attend une nouvelle décision.");
    // Only the one that failed keeps when it was decided: the other waits as if none came.
    expect(html.match(/Décidée/g)?.length).toBe(1);
    expect(html).toContain(">Échouée</span>");
    expect(html).toContain("La session n'a pas construit cette amélioration. À valider de nouveau dans ThinnyTT, ou à refuser.");
    // A proposal that never left is not said to have stopped.
    const fresh = buildRoutinePageHtml({ model: model({ proposals: [proposal()] }), lang: "fr", now: NOW });
    expect(fresh).not.toContain("Elle attend une nouvelle décision.");
    expect(fresh).not.toContain("À valider de nouveau");
    const english = buildRoutinePageHtml({ model: page, lang: "en", now: NOW });
    expect(english).toContain("The launch of this improvement stopped before its work (plan limit, network, Mac asleep, or stopped).");
    expect(english).toContain("It waits for a new decision.");
    expect(english).toContain("The session did not build this improvement. To be validated again in ThinnyTT, or refused.");
  });

  test("the recap of the page shown stays closed under it, as the console keeps it", () => {
    const base = model();
    const html = buildRoutinePageHtml({
      model: base.current ? { ...base, current: { ...base.current, recap: "- 30 nouveautés.\n- le projet d'abord." } } : base,
      lang: "fr",
      now: NOW,
    });
    expect(html).toContain("<section><details><summary>Résumé</summary><p>- 30 nouveautés.<br>- le projet d'abord.</p></details></section>");
    // It sits between the page shown and the history, and nothing is added without a recap.
    expect(html.indexOf("<summary>Résumé</summary>")).toBeGreaterThan(html.indexOf("</section>"));
    expect(html.indexOf("<summary>Résumé</summary>")).toBeLessThan(html.indexOf("Historique des exécutions"));
    expect(buildRoutinePageHtml({ model: base, lang: "fr", now: NOW })).not.toContain("<summary>Résumé</summary>");
  });

  test("the page of one run carries its page, its recap and the order of the task", () => {
    const html = buildRoutineEntryPageHtml({
      schedule: schedule(),
      entry: entry(),
      reportHtml: PAGE,
      recap: "- 30 nouveautés.\n- le projet d'abord.",
      answer: null,
      lang: "fr",
      now: NOW,
    });
    expect(html).toContain('<a href="index.html">Veille du matin</a>');
    expect(html).toContain("Exécution aujourd'hui à 08:00");
    expect(html).toContain("À jour");
    expect(html).toContain(PAGE);
    expect(html).toContain("30 nouveautés.<br>- le projet d'abord.");
    expect(html).toContain("Ordre de la tâche");
    const bare = buildRoutineEntryPageHtml({
      schedule: schedule(),
      entry: entry({ outcome: "silent", hasPage: false }),
      reportHtml: "",
      recap: "",
      answer: "J'attends la fin du run.",
      lang: "en",
      now: NOW,
    });
    expect(bare).toContain("J'attends la fin du run.");
    expect(bare).toContain("Ended without a page");
  });

  test("every class of the vocabulary of a report has a rule in the style of the page", () => {
    for (const name of [...REPORT_VOCABULARY.layouts, ...REPORT_VOCABULARY.states]) {
      expect(ROUTINE_PAGE_STYLE.includes(`.${name}`)).toBe(true);
    }
    expect(ROUTINE_PAGE_STYLE.includes(".rt table")).toBe(true);
    expect(ROUTINE_PAGE_STYLE.includes("@media (prefers-color-scheme:dark)")).toBe(true);
  });
});

describe("The run of a turn and the refusals of the daemon", () => {
  const planned = (id: string, launchedAt: string) => entry({ id, launchedAt, manual: false, endedAt: null });
  const typed = (id: string, endedAt: string) => entry({ id, launchedAt: endedAt, manual: true, endedAt });
  const entries = [
    planned("run-1", "2026-12-25T07:00:17.844Z"),
    planned("run-2", "2026-12-25T08:00:17.844Z"),
    typed("run-3", "2026-12-25T09:15:02.000Z"),
  ];

  test("the latest run launched before a turn answers, and a typed order kept inside it first", () => {
    expect(routineEntryOfTurn(entries, { startedAt: "2026-12-25T07:00:26.391Z" })?.id).toBe("run-1");
    expect(
      routineEntryOfTurn(entries, { startedAt: "2026-12-25T08:00:30.000Z", endedAt: "2026-12-25T08:40:00.000Z" })?.id
    ).toBe("run-2");
    expect(
      routineEntryOfTurn(entries, { startedAt: "2026-12-25T09:00:00.000Z", endedAt: "2026-12-25T09:15:01.000Z" })?.id
    ).toBe("run-3");
    // The turn of run-1 ended at 07:27: the typed order kept at 09:15 never stands for it.
    expect(
      routineEntryOfTurn(entries, { startedAt: "2026-12-25T07:00:26.391Z", endedAt: "2026-12-25T07:27:04.000Z" })?.id
    ).toBe("run-1");
    // Before the first run, without a time to read, or without runs, no run answers.
    expect(routineEntryOfTurn(entries, { startedAt: "2026-12-24T09:00:00.000Z" })).toBeNull();
    expect(routineEntryOfTurn(entries, { startedAt: null })).toBeNull();
    expect(routineEntryOfTurn([], { startedAt: "2026-12-25T07:00:26.391Z" })).toBeNull();
  });

  test("every refusal has its sentence in both languages, and the daemon answers the English one", () => {
    const codes = Object.keys(ROUTINE_WORDS.fr.refusal) as RoutineRefusal[];
    expect(codes.length).toBe(11);
    expect(Object.keys(ROUTINE_WORDS.en.refusal).sort()).toEqual([...codes].sort());
    for (const code of codes) {
      expect(ROUTINE_WORDS.fr.refusal[code].endsWith(".")).toBe(true);
      expect(ROUTINE_WORDS.en.refusal[code].endsWith(".")).toBe(true);
      expect(routineRefusal(code)).toEqual({ ok: false, code, error: ROUTINE_WORDS.en.refusal[code] });
    }
  });
});

describe("The links of the page of a task", () => {
  const DEAD = "https://example.org/notes/b?x=1&amp;y=2";
  const GUEST = "https://www.linkedin.com/jobs/view/7000000001";
  const LINKS =
    `<p><a href="https://example.org/notes/a">Note A</a> <a href="${DEAD}">Note B</a> ` +
    `<a href="https://example.org/notes/a">Encore A</a> <a href="${GUEST}">Annonce</a></p>`;
  const CHECKED = "2026-12-25T07:10:00.000Z";
  const read = (dead: string[], unread: number, total: number): RoutineLinkCheck => ({ checkedAt: CHECKED, dead, unread, total });
  const WHEN = "aujourd'hui à 08:10";

  test("are read once each, as their anchors read them", () => {
    expect(routineLinksOf(LINKS)).toEqual(["https://example.org/notes/a", DEAD, GUEST]);
    expect(routineLinksOf("<p>Sans lien.</p>")).toEqual([]);
  });

  test("one that did not answer keeps its address, and is said beside its text", () => {
    const marked = markRoutineLinks(LINKS, [DEAD], "fr");
    expect(marked).toContain(
      `<a href="${DEAD}" data-link="dead">Note B</a><span class="rt-link-dead"> (lien qui ne répond pas)</span>`
    );
    expect(marked).toContain('<a href="https://example.org/notes/a">Note A</a>');
    expect(marked.match(/data-link="dead"/g)).toHaveLength(1);
    expect(markRoutineLinks(LINKS, [DEAD], "en")).toContain("(link that does not answer)");
    // Nothing dead, an address that is not on the page, a page without a link: it comes back as it came.
    expect(markRoutineLinks(LINKS, [], "fr")).toBe(LINKS);
    expect(markRoutineLinks(LINKS, ["https://example.org/elsewhere"], "fr")).toBe(LINKS);
    expect(markRoutineLinks("<p>Sans lien.</p>", [DEAD], "fr")).toBe("<p>Sans lien.</p>");
  });

  test("the page says what answered, and never counts a link that could not be read among those that did", () => {
    // Nothing before a reading, on a page without a link, or without a page.
    expect(routineLinksLine(null, "fr", NOW)).toBeNull();
    expect(routineLinksLine({ checkedAt: null, dead: [], unread: 3, total: 3 }, "fr", NOW)).toBeNull();
    expect(routineLinksLine(read([], 0, 0), "fr", NOW)).toBeNull();
    expect(routineLinksLine(read([], 0, 4), "fr", NOW)).toBe(`Liens vérifiés ${WHEN} : les 4 de cette page répondent.`);
    expect(routineLinksLine(read([], 0, 1), "fr", NOW)).toBe(`Lien vérifié ${WHEN} : celui de cette page répond.`);
    expect(routineLinksLine(read([DEAD], 0, 3), "fr", NOW)).toBe(`Liens vérifiés ${WHEN} : 1 sur 3 ne répond pas, il est marqué.`);
    expect(routineLinksLine(read([DEAD, GUEST], 0, 3), "fr", NOW)).toBe(
      `Liens vérifiés ${WHEN} : 2 sur 3 ne répondent pas, ils sont marqués.`
    );
    // Two links answered and one could not be read: it is not said that all three answer.
    expect(routineLinksLine(read([], 1, 3), "fr", NOW)).toBe(
      `Liens vérifiés ${WHEN} : les autres répondent ; 1 ne peut pas être vérifié.`
    );
    expect(routineLinksLine(read([], 2, 3), "fr", NOW)).toBe(
      `Liens vérifiés ${WHEN} : les autres répondent ; 2 ne peuvent pas être vérifiés.`
    );
    expect(routineLinksLine(read([DEAD], 1, 3), "fr", NOW)).toBe(
      `Liens vérifiés ${WHEN} : 1 sur 3 ne répond pas, il est marqué ; 1 ne peut pas être vérifié.`
    );
    // Not one link could be read: the page says it, and never that the links answer.
    expect(routineLinksLine(read([], 3, 3), "fr", NOW)).toBe("Liens de cette page non vérifiés : 3 ne peuvent pas être vérifiés.");
    expect(routineLinksLine(read([], 1, 1), "fr", NOW)).toBe("Liens de cette page non vérifiés : 1 ne peut pas être vérifié.");
    for (const lang of ["fr", "en"] as RoutineLang[]) {
      expect(routineLinksLine(read([DEAD], 0, 3), lang, NOW)).not.toContain(String.fromCharCode(0x2014));
    }
    expect(routineLinksLine(read([DEAD], 0, 3), "en", NOW)).toMatch(/^Links checked today at 08:10: 1 of 3 does not answer, it is marked\.$/);
    expect(routineLinksLine(read([DEAD, GUEST], 2, 4), "en", NOW)).toMatch(
      /^Links checked today at 08:10: 2 of 4 do not answer, they are marked; 2 cannot be checked\.$/
    );
    expect(routineLinksLine(read([], 0, 4), "en", NOW)).toMatch(/^Links checked today at 08:10: all 4 on this page answer\.$/);
    expect(routineLinksLine(read([], 1, 3), "en", NOW)).toMatch(/^Links checked today at 08:10: the others answer; 1 cannot be checked\.$/);
    expect(routineLinksLine(read([], 2, 2), "en", NOW)).toBe("Links on this page were not checked: 2 cannot be checked.");
  });

  test("the line is drawn under the report of the task and under the report of a run, with the marks", () => {
    const links = read([DEAD], 1, 3);
    const html = buildRoutinePageHtml({
      model: model({ current: { ...model().current!, reportHtml: markRoutineLinks(LINKS, [DEAD], "fr") }, links }),
      lang: "fr",
      agentName: "Claude Code",
      now: NOW,
    });
    expect(html).toContain(`<a href="${DEAD}" data-link="dead">Note B</a><span class="rt-link-dead"> (lien qui ne répond pas)</span>`);
    expect(html).toContain(`<p class="rt-meta">Liens vérifiés ${WHEN} : 1 sur 3 ne répond pas, il est marqué ; 1 ne peut pas être vérifié.</p>`);
    // The style of the file carries the mark and its note.
    expect(ROUTINE_PAGE_STYLE).toContain("a[data-link=dead]");
    expect(ROUTINE_PAGE_STYLE).toContain(".rt-link-dead");
    // Without a reading the page keeps its report and draws no line.
    const unread = buildRoutinePageHtml({
      model: model({ current: { ...model().current!, reportHtml: LINKS } }),
      lang: "fr",
      agentName: "Claude Code",
      now: NOW,
    });
    expect(unread).toContain(LINKS);
    expect(unread).not.toContain("Liens vérifiés");
    // The rule of the mark is in the style of every page; no anchor of this one carries it.
    expect(unread).not.toMatch(/<a [^>]*data-link/);
    expect(unread).not.toContain("rt-link-dead\">");
    const run = buildRoutineEntryPageHtml({
      schedule: schedule(),
      entry: entry(),
      reportHtml: markRoutineLinks(LINKS, [DEAD], "en"),
      recap: "",
      answer: null,
      lang: "en",
      now: NOW,
      links,
    });
    expect(run).toContain('data-link="dead"');
    expect(run).toContain("(link that does not answer)");
    expect(run).toMatch(/<p class="rt-meta">Links checked today at 08:10: 1 of 3 does not answer, it is marked; 1 cannot be checked\.<\/p>/);
    expect(
      buildRoutineEntryPageHtml({ schedule: schedule(), entry: entry(), reportHtml: LINKS, recap: "", answer: null, lang: "en", now: NOW })
    ).not.toContain("Links checked");
  });
});
