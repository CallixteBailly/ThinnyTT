import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The words of the quick view (what is at work, the tasks and their last run, their times) are
// pure Foundation, so they are compiled here with the compiler the app uses and driven line by
// line. The clock is fixed to Paris, as the panel fixes its formatters to the language. Without
// clang (no command line tools) the shell could not be built either: the suite says so and moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

// The probe takes no argument: it reads its lines on stdin.
const PROBE_ARGS: string[] = [];
const PROBE_ENV = { TZ: "Europe/Paris" };

// Monday 14 December 2026, 16:40 in Paris.
const NOW = "2026-12-14T15:40:00Z";
const minutesAgo = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();

// An absent field is written "-" by the probe.
const row = (...fields: string[]) => fields.map((field) => (field === "" ? "-" : field)).join(" | ");
// The em dash an agent writes, built here so the file itself never holds one.
const EM = "\u2014";

const loaded = {
  mood: "working",
  activeSessions: [
    {
      id: "s-run",
      title: "Trie la boîte de réception",
      projectName: "ThinnyTT",
      agentType: "claude",
      status: "running",
      lastSummary: "",
      progressText: "Lecture des 12 derniers messages",
      statusSince: minutesAgo(12),
      updatedAt: minutesAgo(1),
    },
    {
      id: "s-wait",
      title: "Corrige le test de la mémoire",
      projectName: "ThinnyTT",
      agentType: "zcode",
      status: "waiting_approval",
      lastSummary: "",
      statusSince: minutesAgo(2),
      updatedAt: minutesAgo(1),
    },
    {
      id: "s-fail",
      title: "Refactor du planificateur",
      projectName: "ThinnyTT",
      agentType: "hermes",
      status: "error",
      lastSummary: "Error: exit code 1",
      statusSince: minutesAgo(35),
      updatedAt: minutesAgo(35),
      origin: "managed",
    },
    // A failure of two days ago, and a session only found on the disk: read in the window, not here.
    { id: "s-old-fail", title: "Vieille erreur", projectName: "P", agentType: "claude", status: "error", lastSummary: "", statusSince: minutesAgo(2880), updatedAt: minutesAgo(2880), origin: "managed" },
    { id: "s-noise", title: "Sous-session", projectName: "P", agentType: "zcode", status: "error", lastSummary: "", statusSince: minutesAgo(5), updatedAt: minutesAgo(5), origin: "discovered" },
    // A conversation that ended well and stayed open: the quick view leaves it to the window.
    { id: "s-done", title: "Ancienne", projectName: "P", agentType: "claude", status: "completed", lastSummary: "", updatedAt: "2026-12-14T10:00:00.000Z" },
  ],
  pendingApprovals: [
    { id: "apr-1", sessionId: "s-wait", agentType: "zcode", toolName: "Bash", description: "bun test packages/daemon", createdAt: minutesAgo(1) },
  ],
  routines: [
    {
      id: "r-1",
      title: "Test",
      enabled: true,
      timing: { kind: "daily", time: "07:26" },
      nextRunAt: "2026-12-15T06:26:00.000Z",
      lastRun: {
        id: "run-1",
        launchedAt: "2026-12-14T06:26:00.000Z",
        outcome: "done",
        error: null,
        sessionId: "s-9",
        hasReport: true,
        recap: "- Boîte triée.\n- 3 messages attendent ta réponse.\n- Détail plus bas.",
        summary: null,
      },
    },
    {
      id: "r-2",
      title: "Veille concurrentielle",
      enabled: true,
      timing: { kind: "every", everyMinutes: 120 },
      nextRunAt: "2026-12-14T15:41:00.000Z",
      lastRun: { id: "run-2", launchedAt: minutesAgo(30), outcome: "running", error: null, sessionId: "s-10", hasReport: false, recap: null, summary: "Lecture des flux." },
    },
    {
      id: "r-3",
      title: "Sauvegarde",
      enabled: true,
      timing: { kind: "weekly", weekdays: [1, 5], time: "18:30" },
      nextRunAt: "2026-12-14T17:30:00.000Z",
      lastRun: { id: "run-3", launchedAt: "2026-12-12T17:30:00.000Z", outcome: "failed", error: "The folder of the task no longer exists.", sessionId: null, hasReport: false, recap: null, summary: null },
    },
    {
      id: "r-4",
      title: "Rapport hebdo",
      enabled: true,
      timing: { kind: "every", everyMinutes: 4320 },
      nextRunAt: minutesAgo(10),
      lastRun: { id: "run-4", launchedAt: "2026-12-13T22:30:00.000Z", outcome: "skipped", error: "Deferred during quiet hours.", sessionId: null, hasReport: false, recap: null, summary: null },
    },
    {
      id: "r-5",
      title: "Point du vendredi",
      enabled: true,
      timing: { kind: "weekly", weekdays: [5], time: "08:00" },
      nextRunAt: "2026-12-18T07:00:00.000Z",
      lastRun: {
        id: "run-5",
        launchedAt: "2026-12-14T06:00:00.000Z",
        outcome: "missed",
        error: "Missed while ThinnyTT was closed: planned for 2026-12-14T06:00:00.000Z.",
        sessionId: null,
        hasReport: false,
        recap: null,
        summary: null,
      },
    },
    { id: "r-6", title: "Repas du soir", enabled: false, timing: { kind: "daily", time: "19:30" }, nextRunAt: null, lastRun: null },
    { id: "r-7", title: "Nouvelles du matin", enabled: true, timing: { kind: "once", at: "2027-01-04T08:00:00Z" }, nextRunAt: "2027-01-04T08:00:00Z", lastRun: null },
    // A run that wrote no recap block: the last answer of the agent, in Markdown, becomes the excerpt.
    {
      id: "r-8",
      title: "Veille du soir",
      enabled: true,
      timing: { kind: "daily", time: "08:00" },
      nextRunAt: "2026-12-19T07:00:00.000Z",
      lastRun: { id: "run-8", launchedAt: minutesAgo(45), outcome: "done", error: null, sessionId: "s-11", hasReport: false, recap: null, summary: `## Bilan ${EM} du jour\n\n**Méthode** : lecture.` },
    },
  ],
  activeMissions: [
    {
      id: "mis-1",
      goal: "Prépare le voyage à Lyon",
      language: "fr",
      status: "running",
      steps: [],
      summary: "Étape 2 sur 4 : les hôtels",
      createdAt: minutesAgo(10),
      updatedAt: minutesAgo(3),
    },
  ],
};

const empty = { mood: "idle", activeSessions: [], pendingApprovals: [] };

suite("native quick view of the Slime", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-quick-"));
    const out = join(workDir, "quick-view");
    const build = spawnSync(
      "clang",
      [
        "-fobjc-arc",
        "-Wall",
        "-Wextra",
        "-Wno-unused-parameter",
        "-framework",
        "Foundation",
        "-I",
        join(SRC, "src"),
        "-o",
        out,
        join(SRC, "src", "ThinnyModels.m"),
        join(SRC, "src", "ThinnyQuickView.m"),
        join(SRC, "tests", "quick-view-main.m"),
      ],
      { encoding: "utf8" },
    );
    if (build.status !== 0) {
      throw new Error(`clang failed:\n${build.stderr}`);
    }
    binary = out;
  });

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  const run = (lines: string[]): string[] => {
    if (!binary) throw new Error("quick view not compiled");
    const result = spawnSync(binary, PROBE_ARGS, { input: lines.join("\n") + "\n", encoding: "utf8", env: PROBE_ENV });
    if (result.status !== 0) {
      throw new Error(`quick view exited with ${result.status}: ${result.stderr}`);
    }
    return result.stdout.replace(/\n$/, "").split("\n");
  };

  const rows = (lang: "fr" | "en", state: unknown, voice = "idle") => run([`lang\t${lang}`, `rows\t${JSON.stringify(state)}\t${NOW}\t${voice}`]);

  test("counts what waits and what runs on one line, and says nothing else when all is quiet", () => {
    expect(
      run([
        `status\t${JSON.stringify(empty)}\tidle\t${NOW}`,
        `status\t${JSON.stringify({ ...empty, mood: "standby" })}\tstandby\t${NOW}`,
        `status\t${JSON.stringify({ ...empty, mood: "working" })}\tlistening\t${NOW}`,
        `status\t${JSON.stringify({ ...empty, mood: "working" })}\tspeaking\t${NOW}`,
        // His base holds three questions of the assistant left without an answer: they wait, they do not run.
        `status\t${JSON.stringify({ ...empty, activeMissions: [1, 2, 3].map((n) => ({ id: `mis-${n}`, goal: `Question ${n}`, language: "fr", status: "waiting_human", steps: [], summary: "", createdAt: minutesAgo(60), updatedAt: minutesAgo(60) })) })}\tidle\t${NOW}`,
        `status\t${JSON.stringify({ ...empty, activeMissions: [{ id: "mis-1", goal: "Question", language: "fr", status: "waiting_human", steps: [], summary: "", createdAt: minutesAgo(60), updatedAt: minutesAgo(60) }] })}\tidle\t${NOW}`,
      ]),
    ).toEqual(["Rien en cours", "En veille · Dis « hello Thinny »", "À l'écoute", "Parle", "3 missions en attente", "1 mission en attente"]);
    expect(rows("fr", loaded, "listening")[0]).toBe("À l'écoute · 1 accord à donner · 2 en cours · 1 en échec");
    expect(rows("en", loaded)[0]).toBe("1 approval to give · 2 running · 1 failed");
  });

  test("lists the permissions first, then what runs, then the tasks by next run, then the paused ones", () => {
    expect(rows("fr", loaded)).toEqual([
      "1 accord à donner · 2 en cours · 1 en échec",
      row("conversation", "waiting", "Corrige le test de la mémoire", "", "ThinnyTT · ZCode", "Accord attendu", " depuis 2 min", "Bash", "bun test packages/daemon", "", "s-wait", "apr-1"),
      row("conversation", "running", "Trie la boîte de réception", "", "ThinnyTT · Claude", "En cours", " depuis 12 min", "", "Lecture des 12 derniers messages", "open", "s-run", ""),
      row("conversation", "running", "Prépare le voyage à Lyon", "", "", "Mission en cours", " depuis 3 min", "", "Étape 2 sur 4 : les hôtels", "open", "", ""),
      row("conversation", "failed", "Refactor du planificateur", "", "ThinnyTT · Hermes", "En échec", " il y a 35 min", "", "Error: exit code 1", "open", "s-fail", ""),
      row("routine", "skipped", "Rapport hebdo", "En retard (10 min)", "Tous les 3 j", "Passée", "", "", "Reportée pendant les heures calmes.", "", "", ""),
      row("routine", "running", "Veille concurrentielle", "Aujourd'hui à 16:41", "Toutes les 2 h", "En cours", " depuis 30 min", "", "Lecture des flux.", "open", "s-10", ""),
      row("routine", "failed", "Sauvegarde", "Aujourd'hui à 18:30", "Le lun. et ven. à 18:30", "En échec", " sam. 18:30", "", "Le dossier de la tâche n'existe plus.", "", "", ""),
      row("routine", "done", "Test", "Demain à 07:26", "Chaque jour à 07:26", "Terminée", " aujourd'hui 07:26", "", "Boîte triée.\\n3 messages attendent ta réponse.", "report", "s-9", ""),
      row("routine", "missed", "Point du vendredi", "ven. 18 déc. à 08:00", "Le ven. à 08:00", "Manquée", " pendant la fermeture de ThinnyTT (prévue le 14 déc. 07:00)", "", "", "", "", ""),
      row("routine", "done", "Veille du soir", "sam. 19 déc. à 08:00", "Chaque jour à 08:00", "Terminée", " il y a 45 min", "", "Bilan - du jour Méthode : lecture.", "open", "s-11", ""),
      row("routine", "never", "Nouvelles du matin", "lun. 4 janv. à 09:00", "Le 4 janv. à 09:00", "Jamais lancée", "", "", "", "", "", ""),
      row("routine", "paused", "Repas du soir", "En pause", "Chaque jour à 19:30", "Jamais lancée", "", "", "", "", "", ""),
    ]);
    expect(rows("fr", empty)).toEqual(["Rien en cours"]);
  });

  test("keeps a failure to the last hour and to what the daemon launched, three rows at the most", () => {
    const failure = (id: string, minutes: number, origin?: string) => ({
      id,
      title: id,
      projectName: "P",
      agentType: "claude",
      status: "error",
      lastSummary: "",
      statusSince: minutesAgo(minutes),
      updatedAt: minutesAgo(minutes),
      ...(origin ? { origin } : {}),
    });
    const failures = {
      ...empty,
      activeSessions: [
        failure("f-1", 61, "managed"),
        failure("f-2", 59, "managed"),
        failure("f-0", 30, "managed"),
        failure("f-3", 20, "managed"),
        failure("f-4", 5, "managed"),
        failure("f-5", 1, "discovered"),
        failure("f-6", 1),
      ],
    };
    const failed = (id: string, ago: string) => row("conversation", "failed", id, "", "P · Claude", "En échec", ` ${ago}`, "", "", "open", id, "");
    // Four failed in the hour: the line says four, the column reads the three newest.
    expect(rows("fr", failures)).toEqual(["4 en échec", failed("f-4", "il y a 5 min"), failed("f-3", "il y a 20 min"), failed("f-0", "il y a 30 min")]);
    expect(rows("en", failures)[0]).toBe("4 failed");
  });

  test("says the same in English, with a mission waiting for an answer in the words of the reader", () => {
    const english = JSON.parse(JSON.stringify(loaded).replace(/Trie la boîte de réception/g, "Sorts the inbox"));
    english.activeSessions[0].progressText = "Reading the last 12 messages";
    english.activeSessions[1].title = "Fixes the memory test";
    english.activeSessions[2].title = "Scheduler refactor";
    english.activeMissions[0] = { ...english.activeMissions[0], goal: "Plans the trip to Lyon", status: "waiting_human", summary: "Step 2 of 4: hotels" };
    english.routines[0].title = "Inbox recap";
    english.routines[0].lastRun.recap = "- Inbox sorted.\n- 3 messages await your answer.\n- Detail below.";
    english.routines[1].title = "Watch of the rivals";
    english.routines[1].lastRun.summary = "Reading the feeds.";
    english.routines[2].title = "Backup";
    english.routines[3].title = "Weekly report";
    english.routines[4].title = "Friday point";
    english.routines[5].title = "Dinner";
    english.routines[6].title = "Morning news";
    english.routines[7].title = "Evening watch";
    expect(rows("en", english, "speaking")).toEqual([
      "Speaking · 1 approval to give · 1 mission waiting · 1 running · 1 failed",
      row("conversation", "waiting", "Fixes the memory test", "", "ThinnyTT · ZCode", "Waiting for your OK", " for 2 min", "Bash", "bun test packages/daemon", "", "s-wait", "apr-1"),
      row("conversation", "running", "Sorts the inbox", "", "ThinnyTT · Claude", "Running", " for 12 min", "", "Reading the last 12 messages", "open", "s-run", ""),
      row("conversation", "waiting", "Plans the trip to Lyon", "", "", "Mission: waiting for your answer", " for 3 min", "", "Step 2 of 4: hotels", "open", "", ""),
      row("conversation", "failed", "Scheduler refactor", "", "ThinnyTT · Hermes", "Failed", " 35 min ago", "", "Error: exit code 1", "open", "s-fail", ""),
      row("routine", "skipped", "Weekly report", "Overdue (10 min)", "Every 3 days", "Skipped", "", "", "Deferred during quiet hours.", "", "", ""),
      row("routine", "running", "Watch of the rivals", "Today at 16:41", "Every 2 h", "Running", " for 30 min", "", "Reading the feeds.", "open", "s-10", ""),
      row("routine", "failed", "Backup", "Today at 18:30", "On Mon and Fri at 18:30", "Failed", " Sat 18:30", "", "The folder of the task no longer exists.", "", "", ""),
      row("routine", "done", "Inbox recap", "Tomorrow at 07:26", "Every day at 07:26", "Done", " today 07:26", "", "Inbox sorted.\\n3 messages await your answer.", "report", "s-9", ""),
      row("routine", "missed", "Friday point", "Fri 18 Dec at 08:00", "On Fri at 08:00", "Missed", " while ThinnyTT was closed (planned for 14 Dec 07:00)", "", "", "", "", ""),
      row("routine", "done", "Evening watch", "Sat 19 Dec at 08:00", "Every day at 08:00", "Done", " 45 min ago", "", "Bilan - du jour Méthode : lecture.", "open", "s-11", ""),
      row("routine", "never", "Morning news", "Mon 4 Jan at 09:00", "On 4 Jan at 09:00", "Never run", "", "", "", "", "", ""),
      row("routine", "paused", "Dinner", "Paused", "Every day at 19:30", "Never run", "", "", "", "", "", ""),
    ]);
  });

  test("says when a task runs next: now, late, today, tomorrow, then the day", () => {
    const next = (lang: "fr" | "en", enabled: 0 | 1, at: string) => run([`lang\t${lang}`, `next\t${enabled}\t${at}\t${NOW}`])[0];
    expect(next("fr", 1, "2026-12-14T15:40:20Z")).toBe("Aujourd'hui à 16:40");
    expect(next("fr", 1, "2026-12-14T15:35:00Z")).toBe("En retard (5 min)");
    expect(next("fr", 1, "2026-12-13T15:35:00Z")).toBe("En retard (hier 16:35)");
    expect(next("fr", 1, "2026-12-21T15:35:00Z")).toBe("lun. 21 déc. à 16:35");
    expect(next("fr", 1, "2026-12-14T15:39:50Z")).toBe("Maintenant");
    expect(next("fr", 1, "-")).toBe("Terminée");
    expect(next("fr", 1, "pas-une-date")).toBe("Terminée");
    expect(next("fr", 0, "2026-12-15T06:26:00.000Z")).toBe("En pause");
    expect(next("en", 1, "2026-12-15T06:26:00.000Z")).toBe("Tomorrow at 07:26");
    expect(next("en", 1, "2026-12-18T07:00:00.000Z")).toBe("Fri 18 Dec at 08:00");
    expect(next("en", 1, "2026-12-14T15:35:00Z")).toBe("Overdue (5 min)");
    expect(next("en", 0, "2026-12-15T06:26:00.000Z")).toBe("Paused");
  });

  test("names the rhythm of a task the way the window does", () => {
    const cadence = (lang: "fr" | "en", timing: unknown) => run([`lang\t${lang}`, `cadence\t${JSON.stringify(timing)}`])[0];
    const timings = [
      { kind: "daily", time: "08:30" },
      { kind: "every", everyMinutes: 30 },
      { kind: "every", everyMinutes: 60 },
      { kind: "every", everyMinutes: 120 },
      { kind: "every", everyMinutes: 1440 },
      { kind: "every", everyMinutes: 4320 },
      { kind: "weekly", weekdays: [5, 1], time: "18:30" },
      { kind: "weekly", weekdays: [1, 3, 5], time: "18:30" },
      { kind: "weekly", weekdays: [], time: "18:30" },
      { kind: "once", at: "2026-12-20T17:30:00Z" },
      { timing: { kind: "daily", time: "09:00" } },
      {},
    ];
    expect((["fr", "en"] as const).flatMap((lang) => timings.map((timing) => cadence(lang, timing)))).toEqual([
      "Chaque jour à 08:30",
      "Toutes les 30 min",
      "Chaque heure",
      "Toutes les 2 h",
      "Chaque jour",
      "Tous les 3 j",
      "Le lun. et ven. à 18:30",
      "Le lun., mer. et ven. à 18:30",
      "Chaque jour à 18:30",
      "Le 20 déc. à 18:30",
      "Chaque jour à 09:00",
      "",
      "Every day at 08:30",
      "Every 30 min",
      "Every hour",
      "Every 2 h",
      "Every day",
      "Every 3 days",
      "On Mon and Fri at 18:30",
      "On Mon, Wed and Fri at 18:30",
      "Every day at 18:30",
      "On 20 Dec at 18:30",
      "Every day at 09:00",
      "",
    ]);
  });

  test("places a past moment in a few words, and a duration in short figures", () => {
    expect(
      run([
        "lang\tfr",
        "ago\t2026-12-14T15:39:45Z\t" + NOW,
        "ago\t2026-12-14T15:28:00Z\t" + NOW,
        "ago\t2026-12-14T07:26:00Z\t" + NOW,
        "ago\t2026-12-13T22:30:00Z\t" + NOW,
        "ago\t2026-12-12T17:30:00Z\t" + NOW,
        "ago\t2026-11-02T17:30:00Z\t" + NOW,
        "ago\t-\t" + NOW,
        "elapsed\t12",
        "elapsed\t754",
        "elapsed\t7200",
        "elapsed\t7500",
        "elapsed\t86400",
        "elapsed\t259200",
      ]),
    ).toEqual(["à l'instant", "il y a 12 min", "aujourd'hui 08:26", "hier 23:30", "sam. 18:30", "2 nov.", "", "12 s", "12 min", "2 h 00", "2 h 05", "1 j", "3 j"]);
    expect(
      run([
        "lang\ten",
        "ago\t2026-12-13T22:30:00Z\t" + NOW,
        "ago\t2026-12-12T17:30:00Z\t" + NOW,
        "ago\t2026-12-14T07:26:00Z\t" + NOW,
        "elapsed\t259200",
      ]),
    ).toEqual(["yesterday 23:30", "Sat 18:30", "today 08:26", "3 d"]);
  });

  test("translates the reasons the daemon writes, and keeps its other words", () => {
    const reasons = ["Monthly spending limit reached.", "Deferred during quiet hours.", "Agent introuvable", "-"];
    const reason = (lang: "fr" | "en") => run([`lang\t${lang}`, ...reasons.map((text) => `reason\t${text}`)]);
    expect(reason("fr")).toEqual(["Limite de dépenses du mois atteinte.", "Reportée pendant les heures calmes.", "Agent introuvable", ""]);
    expect(reason("en")).toEqual(["Monthly spending limit reached.", "Deferred during quiet hours.", "Agent introuvable", ""]);
  });

  test("keeps the first lines of a recap without their bullets, and a reply without its markers", () => {
    expect(
      run([
        "lang\tfr",
        "recap\t- Boîte triée.\\n- 3 messages attendent ta réponse.\\n- Détail plus bas.",
        "recap\t**Fait.** Voici le détail.\\n\\n1. Un point.\\n2) Un autre.\\n\\n* une étoile\\n+ un plus",
        "recap\t-",
        `recap\t- Boîte triée ${EM} 14 messages **classés**.`,
        "plain\t## Rapport du matin\\n\\n**Boîte triée.** Voici ce que `bun test` a donné :\\n\\n- 212 tests verts\\n- 2 à revoir\\n\\n---\\n\\n> Une citation\\nPlain **gras** et *italique*.",
        `plain\t## Analyse ${EM} Outlook\\n\\n**Méthode** : boîte lue.`,
        "plain\t-",
      ]),
    ).toEqual([
      "Boîte triée.\\n3 messages attendent ta réponse.",
      "Fait. Voici le détail.\\nUn point.",
      "",
      "Boîte triée - 14 messages classés.",
      "Rapport du matin Boîte triée. Voici ce que bun test a donné : 212 tests verts 2 à revoir Une citation Plain gras et italique.",
      "Analyse - Outlook Méthode : boîte lue.",
      "",
    ]);
  });

  test("draws no emoji: a title, a step, an error and a reply lose them, and a tick or a bullet stays", () => {
    expect(
      run([
        "lang\tfr",
        "recap\t- ✅ Boîte triée.\\n- 🚀\\n- 📁 3 messages **classés**.",
        "plain\t## ✅ Bilan\\n\\n**Fait** 👍🏽 en 2 h 🚀\\n🚀",
        "reason\tAgent introuvable 🚫",
      ]),
    ).toEqual(["Boîte triée.\\n3 messages classés.", "Bilan Fait en 2 h", "Agent introuvable"]);
    const state = {
      ...empty,
      activeSessions: [
        { id: "s-emoji", title: "🚀 Trie la boîte ✅", projectName: "P", agentType: "claude", status: "running", lastSummary: "", progressText: "✅ 12 messages lus 👍", statusSince: minutesAgo(3), updatedAt: minutesAgo(1) },
        { id: "s-tick", title: "✓ Vérifié ●", projectName: "P", agentType: "claude", status: "error", lastSummary: "Erreur ⚠️ vue ★", statusSince: minutesAgo(4), updatedAt: minutesAgo(4), origin: "managed" },
      ],
    };
    expect(run([`rows\t${JSON.stringify(state)}\t${NOW}\tidle`])).toEqual([
      "1 en cours · 1 en échec",
      row("conversation", "running", "Trie la boîte", "", "P · Claude", "En cours", " depuis 3 min", "", "12 messages lus", "open", "s-emoji", ""),
      row("conversation", "failed", "✓ Vérifié ●", "", "P · Claude", "En échec", " il y a 4 min", "", "Erreur vue ★", "open", "s-tick", ""),
    ]);
  });
});
