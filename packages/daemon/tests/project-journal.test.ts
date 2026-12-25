import { describe, expect, test } from "bun:test";
import type {
  AssistantMission,
  ProjectRecord,
  ScheduleRecord,
  SessionRecord,
  SlimeRoutineItem,
  SlimeRoutineOutcome,
} from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";
import { parseGitLog, parseGitStatusJournal, type GitJournal } from "../src/git";
import {
  buildProjectJournal,
  doneLine,
  failureIsPending,
  pathIsIn,
  readProjectJournal,
  scheduleBelongsTo,
  type JournalReads,
  type JournalSources,
} from "../src/project-journal";

const NOW = new Date();
/** An ISO date that many minutes ago: built from the clock, so the test holds next year too. */
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const PROJECT: ProjectRecord = {
  id: "p-atelier",
  name: "Atelier",
  path: "/tmp/atelier",
  defaultAgent: "claude",
  gitBranch: null,
  instructions: "",
  createdAt: ago(600),
  updatedAt: ago(600),
};

function session(id: string, overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id,
    projectId: PROJECT.id,
    projectName: PROJECT.name,
    agentType: "claude",
    nativeSessionId: null,
    cwd: PROJECT.path,
    worktreePath: null,
    title: id,
    titleSource: "daemon",
    status: "completed",
    origin: "managed",
    lastSummary: "",
    missionId: null,
    closedAt: null,
    archivedAt: null,
    createdAt: ago(300),
    updatedAt: ago(60),
    lastActivityAt: ago(60),
    ...overrides,
  };
}

function schedule(id: string, overrides: Partial<ScheduleRecord> = {}): ScheduleRecord {
  return {
    id,
    title: id,
    prompt: "Fais le point.",
    agentType: "claude",
    projectId: PROJECT.id,
    cwd: null,
    timing: { kind: "daily", time: "09:00" },
    target: "new",
    enabled: true,
    sessionId: null,
    lastRunAt: null,
    nextRunAt: ago(-600),
    runCount: 0,
    createdAt: ago(600),
    updatedAt: ago(600),
    ...overrides,
  };
}

/** A run of an hour ago that ended the given way. */
function runOf(outcome: SlimeRoutineOutcome, error: string | null = null): NonNullable<SlimeRoutineItem["lastRun"]> {
  return {
    id: `run-${outcome}`,
    launchedAt: ago(60),
    outcome,
    error,
    sessionId: null,
    hasReport: false,
    recap: null,
    headline: null,
    summary: null,
  };
}

function routineOf(task: ScheduleRecord, lastRun: SlimeRoutineItem["lastRun"] = null): SlimeRoutineItem {
  return {
    id: task.id,
    title: task.title,
    enabled: task.enabled,
    timing: task.timing,
    nextRunAt: task.nextRunAt,
    lastRunAt: task.lastRunAt,
    runCount: task.runCount,
    lastRun,
  };
}

function mission(id: string, overrides: Partial<AssistantMission> = {}): AssistantMission {
  return {
    id,
    goal: id,
    language: "fr",
    status: "running",
    steps: [],
    summary: "",
    createdAt: ago(120),
    updatedAt: ago(30),
    ...overrides,
  };
}

function sources(overrides: Partial<JournalSources> = {}): JournalSources {
  return {
    sessions: [],
    schedules: [],
    routines: [],
    missions: [],
    facts: [],
    git: null,
    now: NOW,
    ...overrides,
  };
}

const reads: JournalReads = { answerOf: () => null, sessionOfMessage: () => null };

const build = (overrides: Partial<JournalSources>, extra: Partial<JournalReads> = {}) =>
  buildProjectJournal(PROJECT, sources(overrides), { ...reads, ...extra });

describe("the journal of a project", () => {
  test("places each session by its state, and leaves the archived ones out", () => {
    const journal = build({
      sessions: [
        session("s-run", { status: "running", title: "Passe de tests", progressText: "Étape 2 sur 3", lastSummary: "Running: lance les tests" }),
        session("s-wait", { status: "waiting_approval", title: "Refonte du panneau" }),
        session("s-fail", { status: "error", title: "Veille", lastSummary: "Error: Quota dépassé" }),
        session("s-done", { status: "completed", title: "Lecture de la boîte", lastSummary: "3 messages à traiter" }),
        session("s-quiet", { status: "idle", title: "ZCode 1a2b3c4d", lastSummary: "Discovered ZCode session" }),
        session("s-old", { status: "completed", title: "Ancienne", archivedAt: ago(10) }),
      ],
    });
    expect(journal.running.map((item) => item.title)).toEqual(["Passe de tests"]);
    expect(journal.running[0]).toMatchObject({ kind: "session", state: "running", detail: "Étape 2 sur 3", sessionId: "s-run", agentType: "claude" });
    // What waits for an approval comes first, then the failures, as in the Simple list of the sessions.
    expect(journal.waiting.map((item) => [item.title, item.state])).toEqual([
      ["Refonte du panneau", "waiting"],
      ["Veille", "failed"],
    ]);
    expect(journal.waiting.find((item) => item.title === "Veille")?.detail).toBe("Quota dépassé");
    expect(journal.done.map((item) => [item.title, item.detail])).toEqual([["Lecture de la boîte", "3 messages à traiter"]]);
    expect(journal.git).toBe(false);
    expect(journal.memoryNotes).toBe(0);
  });

  test("reads the last answer of a finished session that says nothing yet, and drops one with no name and no answer", () => {
    const answer = "Voici le point de la semaine.\nDeux dossiers avancent, un attend.";
    const journal = build(
      {
        sessions: [
          session("s-named", { title: "Passe de tests", lastSummary: "Outcome: ok" }),
          session("s-unnamed", { title: "ZCode 1a2b3c4d", lastSummary: "Outcome: ok" }),
        ],
      },
      { answerOf: (id) => (id === "s-named" ? answer : null) },
    );
    expect(journal.done.map((item) => [item.title, item.detail])).toEqual([
      ["Passe de tests", "Voici le point de la semaine. Deux dossiers avancent, un attend."],
    ]);
    expect(doneLine("", answer)).toBe("Voici le point de la semaine. Deux dossiers avancent, un attend.");
    expect(doneLine("Discovered ZCode session", null)).toBeNull();
    expect(doneLine("12 tests passent", null)).toBe("12 tests passent");
  });

  test("a scheduled task goes by how its last run ended, and a one-time task that ran is over", () => {
    const daily = schedule("Revue du matin", { lastRunAt: ago(60) });
    const failed = schedule("Sauvegarde", { lastRunAt: ago(60) });
    const missed = schedule("Rapport hebdo", { lastRunAt: ago(60) });
    const paused = schedule("Veille concurrents", { enabled: false });
    const once = schedule("Envoi du dossier", {
      timing: { kind: "once", at: ago(700) },
      enabled: false,
      lastRunAt: ago(90),
      nextRunAt: null,
      runCount: 1,
    });
    const fresh = schedule("Nouvelle tâche");
    const journal = build({
      schedules: [daily, failed, missed, paused, once, fresh],
      routines: [
        routineOf(daily, { ...runOf("done"), headline: "Boîte lue : 3 messages" }),
        routineOf(failed, runOf("failed", "Agent introuvable")),
        routineOf(missed, runOf("missed", "Missed while ThinnyTT was closed.")),
        routineOf(paused, { ...runOf("done"), headline: "Rien de neuf" }),
        routineOf(once, { ...runOf("done"), headline: "Dossier envoyé" }),
        routineOf(fresh),
      ],
    });
    expect(journal.waiting.map((item) => [item.title, item.state, item.detail])).toEqual([
      ["Sauvegarde", "failed", "Agent introuvable"],
      ["Rapport hebdo", "missed", "Missed while ThinnyTT was closed."],
      ["Veille concurrents", "paused", "Rien de neuf"],
      ["Nouvelle tâche", "next", null],
    ]);
    // The latest first: the daily task ran half an hour after the one-time task.
    expect(journal.done.map((item) => [item.title, item.detail, item.nextAt])).toEqual([
      ["Revue du matin", "Boîte lue : 3 messages", daily.nextRunAt],
      ["Envoi du dossier", "Dossier envoyé", null],
    ]);
    expect(journal.done[0]?.agentType).toBe("claude");
  });

  test("a mission of the assistant follows its state, and one of another project stays out", () => {
    const step = {
      id: "st1",
      title: "Relire le dossier",
      agentType: "zcode" as const,
      projectPath: PROJECT.path,
      sessionId: null,
      status: "running" as const,
      attempts: 1,
      lastOutput: "",
    };
    const journal = build({
      sessions: [session("s-wait", { title: "Ancienne session" })],
      missions: [
        mission("Préparer la démo", { steps: [step] }),
        mission("Corriger la facture", {
          status: "waiting_human",
          summary: "Il faut ton accord pour envoyer.",
          steps: [{ ...step, projectPath: "/tmp/ailleurs", sessionId: "s-wait", status: "failed" }],
        }),
        mission("Ancienne mission", { status: "completed", summary: "Terminée.", updatedAt: ago(90 * 24 * 60) }),
        mission("Mission d'ailleurs", { steps: [{ ...step, projectPath: "/tmp/ailleurs" }] }),
        mission("Mission arrêtée", { status: "stopped", steps: [step] }),
      ],
    });
    expect(journal.running.map((item) => [item.title, item.detail, item.agentType])).toEqual([
      ["Préparer la démo", "Relire le dossier", "zcode"],
    ]);
    expect(journal.waiting.map((item) => [item.title, item.state, item.detail, item.sessionId])).toEqual([
      ["Corriger la facture", "waiting", "Il faut ton accord pour envoyer.", "s-wait"],
    ]);
    expect(journal.done.map((item) => item.title)).toEqual(["Ancienne session"]);
  });

  test("what git says: uncommitted work runs, commits to push wait, commits were done", () => {
    const git: GitJournal = {
      branch: "main",
      modified: 2,
      added: 1,
      deleted: 0,
      ahead: 3,
      commits: [
        { hash: "aaa111", subject: "Ajout du journal", author: "Camille", at: ago(30) },
        { hash: "bbb222", subject: "Correctif de la voix", author: "Camille", at: ago(200) },
      ],
    };
    const journal = build({
      sessions: [session("s-done", { title: "Lecture", lastSummary: "Lu", lastActivityAt: ago(90), updatedAt: ago(90) })],
      git,
    });
    expect(journal.git).toBe(true);
    expect(journal.running).toHaveLength(1);
    expect(journal.running[0]?.git).toEqual({ type: "changes", modified: 2, added: 1, deleted: 0, branch: "main" });
    expect(journal.waiting).toHaveLength(1);
    expect(journal.waiting[0]?.git).toEqual({ type: "ahead", count: 3 });
    // The latest first: the commit of half an hour ago, the session, then the older commit.
    expect(journal.done.map((item) => item.title)).toEqual(["Ajout du journal", "Lecture", "Correctif de la voix"]);
    expect(journal.done[0]?.git).toEqual({ type: "commit", hash: "aaa111", subject: "Ajout du journal", author: "Camille" });
    // A clean folder on a branch that is up to date says nothing.
    const quiet = build({ git: { ...git, modified: 0, added: 0, deleted: 0, ahead: 0, commits: [] } });
    expect([...quiet.running, ...quiet.waiting, ...quiet.done]).toEqual([]);
  });

  test("links the notes of the memory to the session whose turn kept them, and to that one only", () => {
    const journal = build(
      {
        sessions: [
          session("s-kept", { title: "Décision de la stack", lastSummary: "Bun retenu" }),
          session("s-bare", { title: "Question rapide", lastSummary: "Répondu" }),
        ],
        facts: [
          { id: "f1", projectId: PROJECT.id, text: "The project tests with Bun.", source: "auto", sourceMessageId: "m-order-1", createdAt: ago(50), updatedAt: ago(50) },
          { id: "f2", projectId: PROJECT.id, text: "The owner wants short recaps.", source: "auto", sourceMessageId: "m-order-1", createdAt: ago(40), updatedAt: ago(40) },
          { id: "f3", projectId: PROJECT.id, text: "Ships on Fridays.", source: "user", createdAt: ago(30), updatedAt: ago(30) },
          { id: "f4", projectId: PROJECT.id, text: "A note of a message the base lost.", source: "auto", sourceMessageId: "m-gone", createdAt: ago(20), updatedAt: ago(20) },
        ],
      },
      { sessionOfMessage: (id) => (id === "m-order-1" ? "s-kept" : null) },
    );
    const kept = journal.done.find((item) => item.title === "Décision de la stack");
    expect(kept?.notes).toEqual(["The project tests with Bun.", "The owner wants short recaps."]);
    expect(journal.done.find((item) => item.title === "Question rapide")?.notes).toBeUndefined();
    expect(journal.memoryNotes).toBe(4);
  });

  test("keeps fifteen entries in the list of what was done, the latest first, and counts the rest", () => {
    const journal = build({
      sessions: Array.from({ length: 20 }, (_, index) =>
        session(`s-${index}`, {
          title: `Session ${index}`,
          lastSummary: `Résumé ${index}`,
          lastActivityAt: ago(index * 10),
          updatedAt: ago(index * 10),
        }),
      ),
    });
    expect(journal.done).toHaveLength(15);
    expect(journal.moreDone).toBe(5);
    expect(journal.done[0]?.title).toBe("Session 0");
    expect(journal.done[14]?.title).toBe("Session 14");
  });

  test("keeps the last commit of a code project in sight when the sessions are newer", () => {
    const git: GitJournal = {
      branch: "main",
      modified: 0,
      added: 0,
      deleted: 0,
      ahead: 0,
      commits: [{ hash: "aaa111", subject: "Dernier commit", author: "Camille", at: ago(5 * 24 * 60) }],
    };
    const journal = build({
      sessions: Array.from({ length: 20 }, (_, index) =>
        session(`s-${index}`, {
          title: `Session ${index}`,
          lastSummary: `Résumé ${index}`,
          lastActivityAt: ago(index * 10),
          updatedAt: ago(index * 10),
        }),
      ),
      git,
    });
    expect(journal.done).toHaveLength(15);
    // The commit of five days ago takes the place of the oldest line shown, and keeps its date.
    expect(journal.done.map((item) => item.title)).toEqual([
      ...Array.from({ length: 14 }, (_, index) => `Session ${index}`),
      "Dernier commit",
    ]);
    expect(journal.moreDone).toBe(6);
  });

  test("a failure waits for the owner a day, then joins what was done with its reason", () => {
    const step = {
      id: "st1",
      title: "Relire le dossier",
      agentType: "zcode" as const,
      projectPath: PROJECT.path,
      sessionId: null,
      status: "running" as const,
      attempts: 1,
      lastOutput: "",
    };
    const journal = build({
      sessions: [
        session("s-fresh", {
          status: "error",
          title: "Veille du jour",
          lastSummary: "Error: Limite de quota atteinte",
          lastActivityAt: ago(3 * 60),
        }),
        session("s-old", {
          status: "error",
          title: "Revue de la semaine",
          lastSummary: "Error: [1308] Usage limit reached",
          lastActivityAt: ago(4 * 24 * 60),
          updatedAt: ago(4 * 24 * 60),
        }),
        session("s-undated", {
          status: "error",
          title: "Sans date d'activité",
          lastSummary: "Error: Le pont s'est fermé",
          lastActivityAt: null,
          updatedAt: ago(5 * 60),
          createdAt: ago(9 * 60),
        }),
      ],
      missions: [
        mission("Mission en échec récente", { status: "failed", updatedAt: ago(30), steps: [step] }),
        mission("Mission en échec ancienne", {
          status: "failed",
          summary: "L'agent a renoncé.",
          updatedAt: ago(3 * 24 * 60),
          steps: [step],
        }),
      ],
    });
    // What waits, the latest first. A failure without a date of activity falls back on its creation.
    expect(journal.waiting.map((item) => [item.title, item.state, item.detail])).toEqual([
      ["Mission en échec récente", "failed", null],
      ["Veille du jour", "failed", "Limite de quota atteinte"],
      ["Sans date d'activité", "failed", "Le pont s'est fermé"],
    ]);
    // What was done, the latest first: the failures of days ago are history, with their reason.
    expect(journal.done.map((item) => [item.title, item.state, item.detail])).toEqual([
      ["Mission en échec ancienne", "failed", "L'agent a renoncé."],
      ["Revue de la semaine", "failed", "[1308] Usage limit reached"],
    ]);
    expect(failureIsPending(null, NOW)).toBe(true);
  });

  test("a task belongs to a project by its project, else by the folder it runs in", () => {
    expect(scheduleBelongsTo(schedule("a"), PROJECT)).toBe(true);
    expect(scheduleBelongsTo(schedule("b", { projectId: null, cwd: "/tmp/atelier/src" }), PROJECT)).toBe(true);
    expect(scheduleBelongsTo(schedule("c", { projectId: null, cwd: "/tmp/atelier-bis" }), PROJECT)).toBe(false);
    expect(scheduleBelongsTo(schedule("d", { projectId: null, cwd: null }), PROJECT)).toBe(false);
    // The project of a task comes first: another project's task is not taken for this one.
    expect(scheduleBelongsTo(schedule("e", { projectId: "p-other", cwd: "/tmp/atelier" }), PROJECT)).toBe(false);
    expect(pathIsIn("/tmp/atelier", "/tmp/atelier")).toBe(true);
    expect(pathIsIn("/tmp/atelier/", "/tmp/atelier")).toBe(true);
    expect(pathIsIn(null, "/tmp/atelier")).toBe(false);
  });

  test("reads the journal from the base: the sessions, the tasks of the project, the notes, and git", async () => {
    const db = new ThinnyDatabase(":memory:");
    const project = db.upsertProject({ name: PROJECT.name, path: PROJECT.path, defaultAgent: "claude", gitBranch: null });
    const kept = db.createSession({
      id: "s-kept",
      projectId: project.id,
      projectName: project.name,
      agentType: "zcode",
      cwd: project.path,
      title: "Mise en place des tests",
      lastSummary: "Outcome: ok",
    });
    const order = db.addMessage({ sessionId: kept.id, role: "user", content: "Mets en place les tests." });
    db.addMessage({ sessionId: kept.id, role: "assistant", content: "Les tests tournent avec Bun." });
    db.createSession({ id: "s-run", projectId: project.id, projectName: project.name, agentType: "claude", cwd: project.path, title: "Documentation", status: "running" });
    db.createSession({ id: "s-elsewhere", projectId: null, projectName: "Aucun projet", agentType: "claude", cwd: "/tmp/ailleurs", title: "Ailleurs", lastSummary: "Fait ailleurs" });
    db.addAssistantFacts(["The project tests with Bun."], "auto", NOW, { messageId: order.id, excerpt: "Mets en place les tests." }, project.id);
    const task = { ...schedule("Revue du matin"), projectId: project.id };
    db.upsertSchedule(task);
    db.upsertSchedule(schedule("Tâche d'ailleurs", { projectId: null, cwd: "/tmp/ailleurs" }));
    const git: GitJournal = { branch: "main", modified: 1, added: 0, deleted: 0, ahead: 0, commits: [] };

    const journal = await readProjectJournal({
      project,
      db,
      routines: () => [routineOf(task, { ...runOf("done"), headline: "Rien à signaler" })],
      git: async () => git,
      now: NOW,
    });
    expect(journal.projectId).toBe(project.id);
    expect(journal.running.map((item) => [item.title, item.git?.type])).toEqual([
      ["Documentation", undefined],
      ["", "changes"],
    ]);
    expect(journal.waiting).toEqual([]);
    expect(journal.done.map((item) => [item.title, item.detail, item.notes])).toEqual([
      ["Mise en place des tests", "Les tests tournent avec Bun.", ["The project tests with Bun."]],
      ["Revue du matin", "Rien à signaler", undefined],
    ]);
    expect(journal.memoryNotes).toBe(1);
    expect(journal.git).toBe(true);

    // Without a repository in the folder, the lists come from the sessions and the tasks alone.
    const bare = await readProjectJournal({ project, db, routines: () => [], git: async () => null, now: NOW });
    expect(bare.git).toBe(false);
    expect(bare.running.map((item) => item.title)).toEqual(["Documentation"]);
    // The task without its routine waits for a run the journal knows nothing of; the task of
    // another folder stays out.
    expect(bare.waiting.map((item) => [item.title, item.state])).toEqual([["Revue du matin", "next"]]);
    expect(bare.done.map((item) => item.title)).toEqual(["Mise en place des tests"]);
    db.close();
  });
});

describe("what git prints, as the journal reads it", () => {
  test("counts the uncommitted work by status, and reads the branch and how far it is ahead", () => {
    const counts = parseGitStatusJournal(
      ["## feat/journal...origin/feat/journal [ahead 2, behind 1]", " M src/a.ts", "A  src/b.ts", "?? src/c.ts", " D src/d.ts", "AM src/e.ts", ""].join("\n"),
    );
    // "AM" is a file added to the index and edited since: it counts as added.
    expect(counts).toEqual({ branch: "feat/journal", modified: 1, added: 3, deleted: 1, ahead: 2 });
    expect(parseGitStatusJournal("## No commits yet on main\n?? README.md")).toEqual({
      branch: "main",
      modified: 0,
      added: 1,
      deleted: 0,
      ahead: 0,
    });
  });

  test("reads the commits, field by field, with their date", () => {
    const commits = parseGitLog(["aaa111\u001fCamille\u001f1765900000\u001fAjout du journal", "bbb222\u001fAlex\u001f1765800000\u001fCorrectif : la voix", ""].join("\n"));
    expect(commits).toEqual([
      { hash: "aaa111", subject: "Ajout du journal", author: "Camille", at: new Date(1765900000 * 1000).toISOString() },
      { hash: "bbb222", subject: "Correctif : la voix", author: "Alex", at: new Date(1765800000 * 1000).toISOString() },
    ]);
    expect(parseGitLog("")).toEqual([]);
  });
});
