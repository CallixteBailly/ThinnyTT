import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_CAPABILITIES,
  GOAL_COMPLETION_MARKER,
  ROUTINE_LIMITS,
  routineHead,
  type AgentAvailability,
  type AgentCapabilities,
  type AgentType,
  type RoutinePageModel,
  type RoutineProposal,
  type ScheduleRecord,
  type ScheduleRun,
  type ScheduleTiming,
  type ServerEvent,
} from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { SCHEDULE_RUNS_KEPT, ThinnyDatabase } from "../src/db";
import type { GoalVerifyRunner } from "../src/goal-verifier";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { routineRuleProposals } from "../src/routine-rules";
import { ROUTINE_LINK_LIMIT, ROUTINE_LINK_TTL_MS, RoutinePages, localAddress, readLink, type LinkReader } from "../src/routine-pages";
import { weekdayIso } from "../src/schedule";
import { buildWakeOrder } from "../src/task-recap";
import { withoutSpecialist } from "./support/brief";
import { QuietAdapter, startQuietServer, type QuietServer } from "./support/quietServer";

/** An agent whose every turn is answered by the script of the test, or held until the test ends it. */
class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };
  /** Every order it received, the blocks of the daemon set aside. */
  public readonly prompts: string[] = [];
  /** Answers an order; null holds the turn open until the test ends it. */
  public script: (prompt: string) => string | null = () => "Rien à signaler.";
  private settle: ((result: TurnResult) => void) | null = null;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const prompt = withoutSpecialist(opts.prompt);
    this.prompts.push(prompt);
    let resolveResult: ((result: TurnResult) => void) | null = null;
    const resultPromise = new Promise<TurnResult>((resolve) => {
      resolveResult = resolve;
    });
    const settle = (result: TurnResult) => {
      if (!resolveResult) return;
      const resolve = resolveResult;
      resolveResult = null;
      this.settle = null;
      resolve(result);
    };
    this.settle = settle;
    const answer = this.script(prompt);
    // The answer comes once the daemon has finished opening the turn.
    if (answer !== null) {
      queueMicrotask(() => settle({ ok: true, nativeSessionId: null, outputText: answer, summary: answer }));
    }
    return {
      handle: {
        cancel: async () =>
          settle({ ok: false, cancelled: true, nativeSessionId: opts.nativeSessionId, outputText: "", summary: "Cancelled" }),
      },
      resultPromise,
    };
  }

  /** Ends the open turn with an answer. */
  public finish(outputText: string): void {
    this.settle?.({ ok: true, nativeSessionId: null, outputText, summary: outputText });
  }

  /** Ends the open turn with a failure. */
  public fail(error: string): void {
    this.settle?.({ ok: false, nativeSessionId: null, outputText: "", summary: error, error });
  }

  /** Ends the open turn as the owner cutting it. */
  public cut(): void {
    this.settle?.({ ok: false, cancelled: true, nativeSessionId: null, outputText: "", summary: "Cancelled" });
  }
}

const fenced = (language: string, text: string): string => `\`\`\`${language}\n${text}\n\`\`\``;
const page = (title: string, ...lines: string[]): string => fenced("report", [`<h1>${title}</h1>`, ...lines].join("\n"));
const recap = (...lines: string[]): string => fenced("recap", lines.map((line) => `- ${line}`).join("\n"));

/** A run as the daemon kept it, with every field of its end set: the record leaves out what is empty. */
const ended = (run: ScheduleRun) => ({
  status: run.status,
  reason: run.reason ?? null,
  error: run.error,
  end: run.end ?? null,
  reportHtml: run.reportHtml ?? null,
  recap: run.recap ?? null,
  answer: run.answer ?? null,
  pending: run.pending ?? null,
  unchanged: run.unchanged === true,
  wakes: run.wakes ?? 0,
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let server: QuietServer | null = null;
let adapter: ScriptedAdapter | null = null;
const dirs: string[] = [];

afterEach(async () => {
  // A turn a test left open is cut before its daemon closes.
  adapter?.cut();
  adapter = null;
  if (server) {
    await server.stop();
    server = null;
  }
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A daemon whose one agent answers by the script, its clock two hours behind the real one. */
async function start(
  script: (prompt: string) => string | null,
  options: { verify?: GoalVerifyRunner; clock?: number; links?: LinkReader } = {},
) {
  adapter = new ScriptedAdapter("claude");
  adapter.script = script;
  const routinesDir = mkdtempSync(join(tmpdir(), "thinny-routines-"));
  dirs.push(routinesDir);
  let clock = options.clock ?? Date.now() - 2 * HOUR;
  server = await startQuietServer({
    adapters: { claude: adapter },
    routinesDir,
    now: () => clock,
    ...(options.verify ? { verifyRunner: options.verify } : {}),
    ...(options.links ? { linkFetch: options.links } : {}),
  });
  // The orders here go to no specialist, the reading of a turn adds nothing, and the page is French.
  server.db.updateSettings({ specialistAgents: false, language: "fr" });
  server.orchestrator.projectMemory.ask = async () => JSON.stringify({ add: [], seen: [], forget: [] });
  return {
    server,
    db: server.db,
    orch: server.orchestrator,
    agent: adapter,
    routinesDir,
    setClock: (value: number) => {
      clock = value;
    },
    clock: () => clock,
  };
}

type Fixture = Awaited<ReturnType<typeof start>>;

/** A folder of its own for the tasks of a test. */
function folder(name: string): string {
  const path = mkdtempSync(join(tmpdir(), `thinny-routine-${name}-`));
  dirs.push(path);
  return path;
}

/** Waits until the session is at rest and the daemon has read how its turn ended. */
async function atRest(db: ThinnyDatabase, sessionId: string | null): Promise<void> {
  for (let tries = 0; tries < 400; tries += 1) {
    const status = sessionId ? db.getSession(sessionId)?.status : null;
    if (status !== "running" && status !== "waiting_approval") break;
    await Bun.sleep(5);
  }
  await Bun.sleep(25);
}

/** Waits until a condition holds: the objective of a session is verified after its turn. */
async function until(read: () => boolean): Promise<void> {
  for (let tries = 0; tries < 400 && !read(); tries += 1) await Bun.sleep(5);
}

/** A task of an hour, in the folder given. */
function task(fixture: Fixture, input: Record<string, unknown>): ScheduleRecord {
  return fixture.orch.schedules.create({
    agentType: "claude",
    timing: { kind: "every", everyMinutes: 60 },
    ...input,
  });
}

/** Runs a task now, a minute later on the clock, and waits for the turn of its run. Answers the run as the daemon kept it. */
async function runOnce(fixture: Fixture, scheduleId: string): Promise<ScheduleRun> {
  fixture.setClock(fixture.clock() + MINUTE);
  const run = await fixture.orch.schedules.runNow(scheduleId);
  await atRest(fixture.db, run?.sessionId ?? null);
  return fixture.db.listScheduleRuns(scheduleId)[0]!;
}

/** A proposal an agent made, kept for a task as the turn of a run keeps it. */
function agentProposal(db: ThinnyDatabase, scheduleId: string, extra: Record<string, unknown> = {}): string {
  return db.addScheduleProposal({
    scheduleId,
    runId: null,
    source: "agent",
    createdAt: new Date().toISOString(),
    title: "Ajouter le source",
    why: "Le source manque à chaque page.",
    order: "Ajoute une colonne Source au tableau des nouveautés.",
    acceptance: ["La page montre une colonne Source", "Les nouveautés sans source disent non précisé"],
    verifyCommand: "grep -c Source rapport.md",
    patch: null,
    ...extra,
  }).id;
}

describe("The rules of the daemon for a scheduled task", () => {
  let counter = 0;
  const run = (end: NonNullable<ScheduleRun["end"]>, extra: Partial<ScheduleRun> = {}): ScheduleRun => ({
    id: `run-${(counter += 1)}`,
    scheduleId: "task",
    scheduledFor: "2026-12-25T07:00:00.000Z",
    sessionId: "session",
    status: "completed",
    error: null,
    createdAt: "2026-12-25T07:00:00.000Z",
    end,
    ...extra,
  });
  const schedule = { id: "task", onlyWhenChanged: false } as ScheduleRecord;

  test("ask for the page of a task whose three last runs wrote none, and not twice", () => {
    const runs = [run("silent"), run("unfinished"), run("silent")];
    const proposals = routineRuleProposals(schedule, runs, [], "fr");
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ title: "Faire écrire sa page à cette tâche", patch: null, verifyCommand: null });
    expect(proposals[0]?.order).toContain("page de rapport");
    expect(proposals[0]?.acceptance).toHaveLength(2);
    expect(routineRuleProposals(schedule, runs, [], "en")[0]?.title).toBe("Make this task write its page");
    // Two runs are not three; an entry asked by hand is not a run of the task.
    expect(routineRuleProposals(schedule, runs.slice(0, 2), [], "fr")).toEqual([]);
    expect(routineRuleProposals(schedule, [run("silent"), run("done", { reason: "manual" }), run("silent")], [], "fr")).toEqual([]);
    // A rule does not ask twice, whatever language the page read when it was refused.
    const refused = {
      ...proposals[0]!,
      id: "proposal",
      scheduleId: "task",
      source: "daemon",
      state: "refused",
      sessionId: null,
      runId: null,
      createdAt: "",
      decidedAt: "",
    } as RoutineProposal;
    expect(routineRuleProposals(schedule, runs, [refused], "en")).toEqual([]);
  });

  test("ask to run only when the result changes, after three identical pages", () => {
    const same = (n: number) => run("done", { id: `same-${n}`, reportHtml: "<h1>Rien de nouveau</h1><p>Situation inchangée.</p>" });
    const runs = [same(1), same(2), same(3)];
    expect(routineRuleProposals(schedule, runs, [], "en")).toEqual([
      expect.objectContaining({ title: "Run only when the result changes", patch: { onlyWhenChanged: true }, order: "" }),
    ]);
    expect(routineRuleProposals(schedule, runs, [], "fr")[0]?.title).toBe("N'exécuter que si le résultat change");
    // A page that moved by one line is a result that changes.
    const moved = run("done", { id: "same-3", reportHtml: "<h1>Rien de nouveau</h1><p>Une nouveauté de plus.</p>" });
    expect(routineRuleProposals(schedule, [moved, runs[1]!, runs[2]!], [], "fr")).toEqual([]);
    // The task already runs only when its result changes.
    expect(routineRuleProposals({ id: "task", onlyWhenChanged: true } as ScheduleRecord, runs, [], "fr")).toEqual([]);
  });

  test("ask to fix three failures in a row, unless an outside cause explains them", () => {
    const runs = [run("failed"), run("failed"), run("failed")];
    expect(routineRuleProposals(schedule, runs, [], "fr")[0]?.title).toBe("Corriger les échecs de cette tâche");
    expect(routineRuleProposals(schedule, runs, [], "en", () => true)).toEqual([]);
    expect(routineRuleProposals(schedule, [run("failed"), run("done"), run("failed")], [], "fr")).toEqual([]);
  });

  test("are written in French and in English, without an em dash, as the order that wakes a task", () => {
    for (const lang of ["fr", "en"] as const) {
      for (const proposal of [
        ...routineRuleProposals(schedule, [run("silent"), run("silent"), run("silent")], [], lang),
        ...routineRuleProposals(schedule, [run("failed"), run("failed"), run("failed")], [], lang),
      ]) {
        expect(JSON.stringify(proposal)).not.toContain("\u2014");
      }
      const order = buildWakeOrder({ minutes: 45, note: "collecte des nouveautés" }, lang);
      expect(order).not.toContain("\u2014");
      expect(order).toContain("45");
      expect(order).toContain("pending");
      expect(order).toContain("collecte des nouveautés");
    }
    expect(buildWakeOrder({ minutes: 1, note: null }, "en")).toContain("1 minute ago");
    expect(buildWakeOrder({ minutes: 45, note: null }, "fr")).toContain("Il y a 45 minutes");
  });
});

describe("The page of a scheduled task", () => {
  test("is one file, written again at each run, and says what changed since the page before", async () => {
    const f = await start((prompt) =>
      prompt.includes("Résume")
        ? [page("30 nouveautés du projet", "<p>Nouveauté unique</p>"), recap("30 nouveautés trouvées", "Rien à signaler"), "Détail technique."].join("\n")
        : "Rien à signaler.",
    );
    const schedule = task(f, { title: "Veille du matin", prompt: "Résume les nouveautés", cwd: folder("scout") });
    const first = await runOnce(f, schedule.id);

    // The run keeps how its order ended: its page, its recap, the words of its answer.
    expect(ended(first)).toMatchObject({ status: "completed", end: "done", unchanged: false, wakes: 0 });
    expect(first.reportHtml).toContain("<h1>30 nouveautés du projet</h1>");
    expect(first.recap).toBe("- 30 nouveautés trouvées\n- Rien à signaler");
    expect(first.answer).toBe("Détail technique.");
    expect(first.endedAt).not.toBeNull();

    const path = f.orch.routinePages.indexPathOf(schedule.id);
    expect(path).toBe(join(f.routinesDir, schedule.id, "index.html"));
    const written = readFileSync(path, "utf8");
    expect(written).toContain("<h1>Veille du matin</h1>");
    expect(written).toContain("30 nouveautés du projet");
    expect(written).toContain(path);
    expect(existsSync(join(f.routinesDir, schedule.id, "runs", `${first.id}.html`))).toBe(true);

    let model = f.orch.routinePage(schedule.id)!;
    expect(model.counts).toEqual({ runs: 1, pages: 1, failed: 0, missed: 0, skipped: 0 });
    expect(model.state).toBe("done");
    expect(model.current).toMatchObject({ runId: first.id, headline: "30 nouveautés du projet" });
    expect(model.changes).toBeNull();
    expect(model.file).toEqual({ path, written: true });

    // The second run rewrites the same file, and lists what the new page changed.
    f.agent.script = () => [page("32 nouveautés du projet", "<p>Nouveauté unique</p>"), recap("32 nouveautés trouvées")].join("\n");
    const second = await runOnce(f, schedule.id);
    model = f.orch.routinePage(schedule.id)!;
    expect(readFileSync(path, "utf8")).not.toBe(written);
    expect(readFileSync(path, "utf8")).toContain("32 nouveautés du projet");
    expect(model.counts.pages).toBe(2);
    expect(model.changes).toMatchObject({ previousRunId: first.id });
    expect(model.changes?.added.join(" ")).toContain("32 nouveautés du projet");
    expect(model.changes?.removed.join(" ")).toContain("30 nouveautés du projet");
    // One page per run that wrote one, and the figures of the head read the runs of the model.
    expect(readdirSync(join(f.routinesDir, schedule.id, "runs")).sort()).toEqual([first.id, second.id].map((id) => `${id}.html`).sort());
    const figures = routineHead({ model, lang: "fr", now: Date.now() }).figures;
    expect(figures.map((figure) => [figure.label, figure.value])).toEqual([
      ["Exécutions", "2"],
      ["Pages écrites", "2"],
      ["Échecs", "0"],
      ["Manquées", "0"],
    ]);
    // The Slime reads the run as the page does.
    expect(f.orch.schedules.slimeRoutines()[0]?.lastRun).toMatchObject({
      id: second.id,
      outcome: "done",
      hasReport: true,
      recap: "- 32 nouveautés trouvées",
    });

    // A page of a run is read alone, and only from its own task.
    expect(f.orch.routineRun(schedule.id, first.id)?.entry).toMatchObject({ id: first.id, outcome: "done" });
    expect(f.orch.routineRun("another-task", first.id)).toBeNull();

    // A change to the task writes its page again; deleting it takes the page away.
    f.orch.schedules.update(schedule.id, { title: "Veille du matin et son relevé" });
    expect(readFileSync(path, "utf8")).toContain("Veille du matin et son relevé");
    f.orch.schedules.delete(schedule.id);
    expect(existsSync(join(f.routinesDir, schedule.id))).toBe(false);
    expect(f.orch.routinePage(schedule.id)).toBeNull();
  });

  test("tells the interfaces it was written again, and keeps a script out of a page", async () => {
    const f = await start(() => [page('Nouveautés <script>alert("x")</script>', "<p>Du texte</p>"), recap("Fait")].join("\n"));
    const events: ServerEvent[] = [];
    const off = f.orch.onEvent((event) => events.push(event));
    const schedule = task(f, { title: "Veille", prompt: "Veille", cwd: folder("veille") });
    await runOnce(f, schedule.id);
    off();
    const written = events.flatMap((event) =>
      event.type === "schedule.page.updated" ? [event.payload.scheduleId] : [],
    );
    expect(written).toContain(schedule.id);
    const run = f.db.listScheduleRuns(schedule.id)[0]!;
    expect(run.reportHtml).not.toContain("<script");
    expect(run.reportHtml).toContain("<p>Du texte</p>");
  });

  test("waits for work left running, then wakes the task to ask for its page", async () => {
    const f = await start((prompt) =>
      prompt.includes("réveille cette tâche")
        ? [page("30 nouveautés du projet"), recap("Collecte finie")].join("\n")
        : "Je lance la collecte des nouveautés en arrière-plan.\n```pending\n45 collecte des nouveautés en cours\n```",
    );
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche les nouveautés", cwd: folder("wake") });
    const waiting = await runOnce(f, schedule.id);
    expect(ended(waiting)).toMatchObject({ end: "pending", pending: { minutes: 45, note: "collecte des nouveautés en cours" } });
    expect(ended(waiting).reportHtml).toBeNull();
    expect(waiting.answer).toBe("Je lance la collecte des nouveautés en arrière-plan.");
    const wake = f.db.listRoutineWakes();
    expect(wake).toHaveLength(1);
    expect(Date.parse(wake[0]!.at)).toBe(f.clock() + 45 * MINUTE);
    expect(wake[0]).toMatchObject({ run_id: waiting.id, schedule_id: schedule.id, session_id: waiting.sessionId });
    const model = f.orch.routinePage(schedule.id)!;
    expect(model.state).toBe("pending");
    expect(model.latest).toMatchObject({ outcome: "pending", wakeAt: wake[0]!.at, wakes: 0, pending: { minutes: 45 } });
    expect(
      f.db.listMessages(waiting.sessionId!).some((message) => message.content.includes("Work left running: ThinnyTT will wake this task in 45 minutes")),
    ).toBe(true);
    expect(readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8")).toContain("Relance prévue");

    // Before the time, nothing is sent.
    f.setClock(f.clock() + 40 * MINUTE);
    expect(await f.orch.settleRoutineWakes()).toBe(0);
    expect(f.agent.prompts).toHaveLength(1);

    // After it, the session of the run is asked for its page, in the language of the settings.
    f.setClock(f.clock() + 6 * MINUTE);
    expect(await f.orch.settleRoutineWakes()).toBe(1);
    expect(f.agent.prompts).toHaveLength(2);
    expect(f.agent.prompts[1]).toContain("ThinnyTT réveille cette tâche planifiée");
    expect(f.agent.prompts[1]).toContain("Il y a 46 minutes");
    expect(f.agent.prompts[1]).toContain("(collecte des nouveautés en cours)");
    expect(f.agent.prompts[1]).toContain("language is `report`");
    expect(f.db.listSessions()).toHaveLength(1);
    expect(f.db.listMessages(waiting.sessionId!).some((message) => message.content.startsWith("Routine woken by ThinnyTT"))).toBe(true);
    await until(() => f.db.getScheduleRun(waiting.id)?.end === "done");

    // The same run is completed: no second run was written for the wake.
    const woken = f.db.listScheduleRuns(schedule.id)[0]!;
    expect({ id: woken.id, ...ended(woken) }).toMatchObject({ id: waiting.id, end: "done", wakes: 1, pending: null });
    expect(woken.reportHtml).toContain("30 nouveautés du projet");
    expect(f.db.listRoutineWakes()).toEqual([]);
    expect(f.db.listScheduleRuns(schedule.id)).toHaveLength(1);
    expect(f.orch.schedules.list()[0]?.runCount).toBe(1);
    expect(f.orch.routinePage(schedule.id)!.counts.pages).toBe(1);
  });

  test("wakes without writing or invoking a specialist, though the specialists are on", async () => {
    const f = await start((prompt) =>
      prompt.includes("réveille cette tâche")
        ? page("30 nouveautés du projet")
        : "Je lance la collecte des nouveautés en arrière-plan.\n```pending\n45 collecte des nouveautés en cours\n```",
    );
    // The specialists are on, as they are by default: the order of the task itself may be handed to one.
    f.db.updateSettings({ specialistAgents: true });
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche les nouveautés", cwd: folder("wake-specialist") });
    const waiting = await runOnce(f, schedule.id);
    expect(ended(waiting).end).toBe("pending");
    const before = f.db.getSession(waiting.sessionId!)!;
    const written = f.db.listSpecialists().length;
    const notes = f.db.listMessages(waiting.sessionId!).length;

    // A wake is the housekeeping of the daemon, not a line of work: it goes to no specialist, writes
    // none, and leaves the session with the one it kept.
    f.setClock(f.clock() + 46 * MINUTE);
    expect(await f.orch.settleRoutineWakes()).toBe(1);
    await until(() => f.db.getScheduleRun(waiting.id)?.end === "done");
    const after = f.db.getSession(waiting.sessionId!)!;
    expect(after.specialistId).toBe(before.specialistId);
    expect(f.db.listSpecialists()).toHaveLength(written);
    const since = f.db.listMessages(waiting.sessionId!).slice(notes);
    expect(since.some((message) => message.content.includes("Specialist written for this line of work"))).toBe(false);
    expect(since.some((message) => message.content.startsWith("Specialist invoked: "))).toBe(false);
    expect(since.some((message) => message.content.startsWith("Routine woken by ThinnyTT"))).toBe(true);
  });

  test("asks once for the page of a first turn that wrote none, unless the setting is off", async () => {
    const f = await start(() => "Rien de nouveau côté nouveautés.");
    f.db.updateSettings({ routineWakes: false });
    const off = task(f, { title: "Sans réveil", prompt: "Regarde", cwd: folder("off") });
    const silent = await runOnce(f, off.id);
    expect(ended(silent)).toMatchObject({ end: "silent", reportHtml: null });
    expect(f.db.listRoutineWakes()).toEqual([]);
    expect(f.orch.routinePage(off.id)!.latestAnswer).toBe("Rien de nouveau côté nouveautés.");

    // On: the page is asked for once, thirty minutes later; a second silence is left alone.
    f.db.updateSettings({ routineWakes: true });
    const on = task(f, { title: "Avec réveil", prompt: "Regarde encore", cwd: folder("on") });
    const first = await runOnce(f, on.id);
    expect(first.end).toBe("silent");
    expect(f.db.listRoutineWakes()).toHaveLength(1);
    f.setClock(f.clock() + 31 * MINUTE);
    expect(await f.orch.settleRoutineWakes()).toBe(1);
    await until(() => f.db.getScheduleRun(first.id)?.wakes === 1);
    await atRest(f.db, first.sessionId!);
    expect(ended(f.db.getScheduleRun(first.id)!)).toMatchObject({ end: "silent", wakes: 1 });
    expect(f.db.listRoutineWakes()).toEqual([]);
    // The wake said what it asked for in the transcript, not in the order of the agent.
    expect(f.agent.prompts.at(-1)).toContain("ThinnyTT réveille cette tâche planifiée");
    expect(
      f.db.listMessages(first.sessionId!).some((message) => message.content.includes("No page written: ThinnyTT will ask again for the page of this run in 30 minutes")),
    ).toBe(true);
  });

  test("gives up on a run that keeps leaving work running, once its wakes are spent", async () => {
    const f = await start(() => "```pending\n1 toujours en cours\n```");
    const schedule = task(f, { title: "Sans fin", prompt: "Continue", cwd: folder("loop") });
    const run = await runOnce(f, schedule.id);
    let sent = 0;
    for (let round = 0; round < ROUTINE_LIMITS.wakeMaxRounds + 2; round += 1) {
      f.setClock(f.clock() + 2 * MINUTE);
      sent += await f.orch.settleRoutineWakes();
      await until(() => f.db.getSession(run.sessionId!)?.status !== "running");
      await Bun.sleep(15);
    }
    expect(sent).toBe(ROUTINE_LIMITS.wakeMaxRounds);
    const kept = ended(f.db.getScheduleRun(run.id)!);
    // The run says what work it left running, and that ThinnyTT stopped asking for its page.
    expect(kept).toMatchObject({
      end: "unfinished",
      wakes: ROUTINE_LIMITS.wakeMaxRounds,
      pending: { minutes: 1, note: "toujours en cours" },
    });
    expect(kept.error).toContain("asked several times");
    expect(f.db.listRoutineWakes()).toEqual([]);
    expect(f.orch.routinePage(schedule.id)!.state).toBe("unfinished");
    expect(f.agent.prompts).toHaveLength(ROUTINE_LIMITS.wakeMaxRounds + 1);
  });

  test("reads a failure, a cut turn and a run that was not delivered as what they are", async () => {
    const f = await start(() => null);
    const failing = task(f, { title: "En échec", prompt: "Échoue", cwd: folder("fail") });
    const first = await f.orch.schedules.runNow(failing.id);
    f.agent.fail("Error: stream stalled");
    await atRest(f.db, first?.sessionId ?? null);
    expect(f.db.listScheduleRuns(failing.id)[0]).toMatchObject({ end: "failed", error: "Error: stream stalled" });
    expect(f.orch.routinePage(failing.id)!.counts.failed).toBe(1);
    expect(readFileSync(f.orch.routinePages.indexPathOf(failing.id), "utf8")).toContain("Error: stream stalled");

    // The owner cuts the turn of the next run.
    const second = await f.orch.schedules.runNow(failing.id);
    f.agent.cut();
    await atRest(f.db, second?.sessionId ?? null);
    expect(f.db.listScheduleRuns(failing.id)[0]).toMatchObject({ end: "cancelled" });
    expect(f.orch.routinePage(failing.id)!.state).toBe("cancelled");

    // An occurrence that comes while the session is at work is passed on; one that fell too far
    // behind is missed, each with the reason of the daemon.
    const held = task(f, { title: "Occupée", prompt: "Tiens", cwd: folder("held"), timing: { kind: "every", everyMinutes: 15 } });
    const open = await f.orch.schedules.runNow(held.id);
    expect(f.db.listScheduleRuns(held.id)).toHaveLength(1);
    f.setClock(Date.parse(f.db.getSchedule(held.id)!.nextRunAt!) + 1000);
    expect(await f.orch.schedules.tick()).toBe(1);
    expect(f.db.listScheduleRuns(held.id)[0]).toMatchObject({ status: "skipped" });
    expect(f.orch.routinePage(held.id)!.state).toBe("skipped");
    const late = task(f, { title: "Tardive", prompt: "Plus tard", cwd: folder("late"), timing: { kind: "every", everyMinutes: 30 } });
    f.setClock(f.clock() + 3 * HOUR);
    expect(await f.orch.schedules.tick()).toBe(0);
    expect(f.db.listScheduleRuns(late.id)[0]).toMatchObject({ status: "skipped", reason: "missed" });
    expect(f.orch.routinePage(late.id)!.counts.missed).toBe(1);
    expect(readFileSync(f.orch.routinePages.indexPathOf(late.id), "utf8")).toContain("Manquée pendant la fermeture de ThinnyTT");
    f.agent.finish([page("Fini"), recap("Fait")].join("\n"));
    await atRest(f.db, open?.sessionId ?? null);
    expect(f.db.listScheduleRuns(held.id).at(-1)?.end).toBe("done");
  });

  test("keeps the proposals of the agent, each once, and says they are decided in the application", async () => {
    const proposals = fenced(
      "proposals",
      JSON.stringify([
        {
          title: "Ajouter le source dans le tableau",
          why: "Le source manque à chaque page.",
          order: "Ajoute une colonne Source au tableau des nouveautés.",
          acceptance: ["La page montre une colonne Source", "Les nouveautés sans source disent non précisé"],
          verifyCommand: "grep -c Source rapport.md",
        },
        { title: "N'exécuter que si le résultat change", why: "La page ne change pas d'un jour à l'autre.", patch: { onlyWhenChanged: true } },
        { title: "Sans ordre ni changement" },
      ]),
    );
    let count = 0;
    const f = await start(() => {
      count += 1;
      return [page(`Nouveautés du jour ${count}`), recap("Fait"), proposals].join("\n");
    });
    const schedule = task(f, { title: "Proposante", prompt: "Propose", cwd: folder("propose") });
    await runOnce(f, schedule.id);
    const run = f.db.listScheduleRuns(schedule.id)[0]!;
    const kept = f.db.listScheduleProposals(schedule.id);
    expect(kept.map((proposal) => [proposal.title, proposal.source, proposal.state, proposal.runId])).toEqual([
      ["Ajouter le source dans le tableau", "agent", "proposed", run.id],
      ["N'exécuter que si le résultat change", "agent", "proposed", run.id],
    ]);
    expect(kept[0]).toMatchObject({
      why: "Le source manque à chaque page.",
      order: "Ajoute une colonne Source au tableau des nouveautés.",
      acceptance: ["La page montre une colonne Source", "Les nouveautés sans source disent non précisé"],
      verifyCommand: "grep -c Source rapport.md",
      patch: null,
    });
    const written = readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8");
    expect(written).toContain("Ajouter le source dans le tableau");
    expect(written).toContain("Le source manque à chaque page.");
    expect(written).toContain("Si tu la valides");
    expect(written).toContain("Change la tâche");

    // The next run proposes the same things: nothing is asked twice.
    await runOnce(f, schedule.id);
    expect(f.db.listScheduleProposals(schedule.id)).toHaveLength(2);
    expect(f.orch.routinePage(schedule.id)!.proposals).toHaveLength(2);
  });

  test("proposes from its rules after three runs without a page, and not twice once refused", async () => {
    const f = await start(() => "Rien à écrire.");
    f.db.updateSettings({ routineWakes: false, language: "fr" });
    const schedule = task(f, { title: "Muet", prompt: "Écris", cwd: folder("mute") });
    await runOnce(f, schedule.id);
    await runOnce(f, schedule.id);
    expect(f.db.listScheduleProposals(schedule.id)).toEqual([]);
    await runOnce(f, schedule.id);
    expect(f.db.listScheduleProposals(schedule.id)).toHaveLength(1);
    expect(f.db.listScheduleProposals(schedule.id)[0]).toMatchObject({
      source: "daemon",
      state: "proposed",
      title: "Faire écrire sa page à cette tâche",
    });
    expect(readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8")).toContain("Faire écrire sa page à cette tâche");

    // Refused, it stays in the history of the page and is not asked again.
    const proposal = f.db.listScheduleProposals(schedule.id)[0]!;
    expect(await f.orch.decideRoutineProposal(proposal.id, "refuse")).toMatchObject({ ok: true });
    expect(f.db.getScheduleProposal(proposal.id)).toMatchObject({ state: "refused" });
    expect(f.db.getScheduleProposal(proposal.id)?.decidedAt).not.toBeNull();
    expect(f.agent.prompts).toHaveLength(3);
    await runOnce(f, schedule.id);
    expect(f.db.listScheduleProposals(schedule.id)).toHaveLength(1);
    expect(readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8")).toContain("Refusée");
  });
});

describe("A proposal validated on the page", () => {
  test("is built by a session of its own, and a command of verification becomes its objective", async () => {
    let verified = 0;
    const verify: GoalVerifyRunner = async () => {
      verified += 1;
      return { code: 0, output: "Source: 3", timedOut: false };
    };
    const f = await start(
      (prompt) =>
        prompt.includes("Apporte cette amélioration")
          ? [page("Colonne Source ajoutée"), recap("Colonne ajoutée", "Tests verts")].join("\n")
          : [page("Nouveautés du jour"), recap("Fait")].join("\n"),
      { verify },
    );
    const cwd = folder("build");
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche", cwd });
    const proposal = agentProposal(f.db, schedule.id);

    const decided = await f.orch.decideRoutineProposal(proposal, "accept");
    expect(decided.ok).toBe(true);
    const sessions = f.db.listSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ cwd, agentType: "claude" });
    const built = f.db.getScheduleProposal(proposal)!;
    expect(built).toMatchObject({ state: "accepted", sessionId: sessions[0]!.id });
    expect(built.decidedAt).not.toBeNull();
    // The order of the session is the proposal, with its criteria and the demand of tests.
    const order = f.agent.prompts[0]!;
    expect(order).toContain("Apporte cette amélioration à la tâche planifiée");
    expect(order).toContain("Constat : Le source manque à chaque page.");
    expect(order).toContain("Ajoute une colonne Source au tableau des nouveautés.");
    expect(order).toContain("Critères d'acceptation");
    expect(order).toContain("1. La page montre une colonne Source");
    expect(order).toContain("2. Les nouveautés sans source disent non précisé");
    expect(order).toContain("Écris les tests nécessaires à cette amélioration");
    expect(order).toContain("language is `report`");
    expect(order).not.toContain("language is `proposals`");
    expect(readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8")).toContain("Lancée");

    // The command became the objective of the session, and its success says the improvement built.
    expect(f.db.getSessionGoal(sessions[0]!.id)).toMatchObject({
      objective: "Ajouter le source",
      verifyCommand: "grep -c Source rapport.md",
    });
    await until(() => f.db.getScheduleProposal(proposal)?.state === "done");
    expect(verified).toBe(1);
    expect(f.db.getSessionGoal(sessions[0]!.id)?.phase).toBe("complete");
    expect(readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8")).toContain("Faite");

    // Decided once: a second decision is refused.
    expect(await f.orch.decideRoutineProposal(proposal, "refuse")).toMatchObject({ ok: false });
    expect(f.db.getScheduleProposal(proposal)?.state).toBe("done");
  });

  test("whose command of verification fails is read as not built", async () => {
    const verify: GoalVerifyRunner = async () => ({ code: 1, output: "Source: 0", timedOut: false });
    const f = await start(() => "Toujours en travail.", { verify });
    f.db.updateSettings({ goalMaxRounds: 1 });
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche", cwd: folder("not-built") });
    const proposal = agentProposal(f.db, schedule.id);
    expect((await f.orch.decideRoutineProposal(proposal, "accept")).ok).toBe(true);
    await until(() => ["done", "failed"].includes(f.db.getScheduleProposal(proposal)?.state ?? ""));
    expect(f.db.getScheduleProposal(proposal)?.state).toBe("failed");
    expect(f.db.getSessionGoal(f.db.listSessions()[0]!.id)?.phase).toBe("blocked");
  });

  test("that fails on its turn is read as not built", async () => {
    const f = await start(() => null);
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche", cwd: folder("failed-build") });
    const proposal = agentProposal(f.db, schedule.id, { verifyCommand: null });
    expect((await f.orch.decideRoutineProposal(proposal, "accept")).ok).toBe(true);
    f.agent.fail("Error: the agent left");
    await until(() => f.db.getScheduleProposal(proposal)?.state === "failed");
    expect(f.db.getScheduleProposal(proposal)?.state).toBe("failed");
  });

  test("whose build stops on the limit of the plan goes back to waiting with its session, and is launched again", async () => {
    const verify: GoalVerifyRunner = async () => ({ code: 0, output: "Source: 3", timedOut: false });
    const f = await start(() => null, { verify });
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche", cwd: folder("plan-limit") });
    const proposal = agentProposal(f.db, schedule.id);
    expect((await f.orch.decideRoutineProposal(proposal, "accept")).ok).toBe(true);
    const first = f.db.listSessions()[0]!;
    // The plan answers that its limit is reached, in the words the agents write it.
    f.agent.fail("API Error: Request rejected (429) · [1308][Usage limit reached for 5 hour. Your limit will reset at 2027-01-05 09:30:00]");
    await until(() => f.db.getScheduleProposal(proposal)?.state === "proposed");
    // Nothing was tried: the proposal waits again, as if none was decided, and keeps the session that stopped.
    expect(f.db.getScheduleProposal(proposal)).toMatchObject({ state: "proposed", sessionId: first.id, decidedAt: null });
    expect(f.db.getSessionGoal(first.id)?.phase).toBe("blocked");
    const file = readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8");
    expect(file).toContain("Proposée");
    expect(file).toContain("Elle attend une nouvelle décision.");
    expect(file).not.toContain("Échouée");

    // Validated again: a session of its own builds it, and its objective verified says it is built.
    f.agent.script = () => [page("Colonne Source ajoutée"), recap("Colonne ajoutée")].join("\n");
    expect((await f.orch.decideRoutineProposal(proposal, "accept")).ok).toBe(true);
    expect(f.db.listSessions()).toHaveLength(2);
    const second = f.db.listSessions().find((session) => session.id !== first.id);
    expect(f.db.getScheduleProposal(proposal)).toMatchObject({ state: "accepted", sessionId: second?.id });
    await until(() => f.db.getScheduleProposal(proposal)?.state === "done");
  });

  test("cut by the owner goes back to waiting; one that failed is launched again or refused from the page", async () => {
    const f = await start(() => null);
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche", cwd: folder("cut-build") });
    const proposal = agentProposal(f.db, schedule.id, { verifyCommand: null });
    expect((await f.orch.decideRoutineProposal(proposal, "accept")).ok).toBe(true);
    const first = f.db.listSessions()[0]!;
    f.agent.cut();
    await until(() => f.db.getScheduleProposal(proposal)?.state === "proposed");
    expect(f.db.getScheduleProposal(proposal)).toMatchObject({ state: "proposed", sessionId: first.id, decidedAt: null });

    // Launched again, the agent fails for a reason of its own: the improvement is read as not built.
    expect((await f.orch.decideRoutineProposal(proposal, "accept")).ok).toBe(true);
    f.agent.fail("Error: the agent left");
    await until(() => f.db.getScheduleProposal(proposal)?.state === "failed");
    const file = readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8");
    expect(file).toContain("Échouée");
    expect(file).toContain("À valider de nouveau dans ThinnyTT, ou à refuser.");

    // It is decided again: a third session builds it.
    expect((await f.orch.decideRoutineProposal(proposal, "accept")).ok).toBe(true);
    expect(f.db.listSessions()).toHaveLength(3);
    f.agent.cut();
    await until(() => f.db.getScheduleProposal(proposal)?.state === "proposed");

    // A failed one may be given up instead: it is kept as refused, and decided no more.
    const other = agentProposal(f.db, schedule.id, { title: "Ajouter une figure", verifyCommand: null });
    expect((await f.orch.decideRoutineProposal(other, "accept")).ok).toBe(true);
    f.agent.fail("Error: the agent left");
    await until(() => f.db.getScheduleProposal(other)?.state === "failed");
    expect(await f.orch.decideRoutineProposal(other, "refuse")).toMatchObject({ ok: true });
    expect(f.db.getScheduleProposal(other)?.state).toBe("refused");
    expect(await f.orch.decideRoutineProposal(other, "accept")).toMatchObject({ ok: false, code: "proposal_decided" });
  });

  test("is built alone: a second improvement of the task is refused while one is being built, and launched once that one is done", async () => {
    const f = await start(() => null);
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche", cwd: folder("one-at-a-time") });
    const first = agentProposal(f.db, schedule.id, { verifyCommand: null });
    const second = agentProposal(f.db, schedule.id, { title: "Ajouter une figure", verifyCommand: null });
    expect((await f.orch.decideRoutineProposal(first, "accept")).ok).toBe(true);
    await until(() => f.db.getSession(f.db.listSessions()[0]!.id)?.status === "running");

    // The turn of the first build is open: the second is refused, and nothing is launched for it.
    expect(await f.orch.decideRoutineProposal(second, "accept")).toEqual({
      ok: false,
      code: "build_busy",
      error: "Another improvement of this task is still being built. Validate this one once that one is done.",
    });
    expect(f.db.getScheduleProposal(second)).toMatchObject({ state: "proposed", sessionId: null, decidedAt: null });
    expect(f.db.listSessions()).toHaveLength(1);
    expect(f.agent.prompts).toHaveLength(1);

    // The first is built: the second can be launched.
    f.agent.finish(page("Colonne Source ajoutée"));
    await until(() => f.db.getScheduleProposal(first)?.state === "done");
    expect((await f.orch.decideRoutineProposal(second, "accept")).ok).toBe(true);
    expect(f.db.listSessions()).toHaveLength(2);

    // A change to the task alone is not a build: it goes through while one is at work.
    const patchId = f.db.addScheduleProposal({
      scheduleId: schedule.id,
      runId: null,
      source: "daemon",
      createdAt: new Date().toISOString(),
      title: "N'exécuter que si le résultat change",
      why: "",
      order: "",
      acceptance: [],
      verifyCommand: null,
      patch: { onlyWhenChanged: true },
    }).id;
    expect(await f.orch.decideRoutineProposal(patchId, "accept")).toMatchObject({ ok: true });
  });

  test("that only changes the task applies it, and one that cannot start goes back to waiting", async () => {
    const f = await start(() => "Rien.");
    const cwd = folder("patch");
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche", cwd });
    const patchId = f.db.addScheduleProposal({
      scheduleId: schedule.id,
      runId: null,
      source: "daemon",
      createdAt: new Date().toISOString(),
      title: "N'exécuter que si le résultat change",
      why: "",
      order: "",
      acceptance: [],
      verifyCommand: null,
      patch: { onlyWhenChanged: true },
    }).id;
    expect(await f.orch.decideRoutineProposal(patchId, "accept")).toMatchObject({ ok: true });
    expect(f.db.getSchedule(schedule.id)?.onlyWhenChanged).toBe(true);
    expect(f.db.getScheduleProposal(patchId)).toMatchObject({ state: "done", sessionId: null });
    expect(f.db.listSessions()).toHaveLength(0);
    expect(f.agent.prompts).toHaveLength(0);

    // A proposal to build in a folder that is gone sends nothing and stays to be decided.
    const gone = join(cwd, "removed");
    mkdirSync(gone, { recursive: true });
    const other = task(f, { title: "Autre", prompt: "Cherche ailleurs", cwd: gone });
    const proposal = agentProposal(f.db, other.id, { title: "Ajouter une figure", order: "Ajoute une figure à la page." });
    rmSync(gone, { recursive: true, force: true });
    const refused = await f.orch.decideRoutineProposal(proposal, "accept");
    expect(refused.ok).toBe(false);
    expect(f.db.getScheduleProposal(proposal)).toMatchObject({ state: "proposed", sessionId: null, decidedAt: null });
    expect(f.agent.prompts).toHaveLength(0);
    expect((await f.orch.decideRoutineProposal("nope", "accept")).ok).toBe(false);
  });
});

describe("An order typed in the session of a task", () => {
  test("that writes a page updates the page of the task as an entry asked by hand; one that writes none changes nothing", async () => {
    let typed = false;
    const f = await start(() =>
      typed
        ? [page("30 nouveautés avec le source"), recap("Source ajouté")].join("\n")
        : [page("30 nouveautés du projet"), recap("30 nouveautés trouvées")].join("\n"),
    );
    const schedule = task(f, { title: "Veille du matin", prompt: "Cherche les nouveautés", cwd: folder("typed") });
    const run = await runOnce(f, schedule.id);
    const sessionId = run.sessionId!;

    typed = true;
    await f.orch.sendMessageToSession(sessionId, "Ajoute le source dans le tableau").turnPromise;
    await atRest(f.db, sessionId);
    let model = f.orch.routinePage(schedule.id)!;
    expect(model.entries.map((entry) => [entry.manual, entry.outcome, entry.hasPage])).toEqual([
      [true, "done", true],
      [false, "done", true],
    ]);
    expect(model.current?.headline).toBe("30 nouveautés avec le source");
    expect(model.changes?.previousRunId).toBe(run.id);
    expect(model.counts.runs).toBe(2);
    expect(readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8")).toContain("30 nouveautés avec le source");
    // The order typed kept its direct answer: no note of a report was added to it.
    expect(f.agent.prompts[1]).toBe("Ajoute le source dans le tableau");

    // A typed order that writes no page leaves the history as it is.
    f.agent.script = () => "Voilà ce que j'en pense.";
    await f.orch.sendMessageToSession(sessionId, "Que penses-tu des nouveautés ?").turnPromise;
    await atRest(f.db, sessionId);
    model = f.orch.routinePage(schedule.id)!;
    expect(model.entries).toHaveLength(2);
    expect(model.current?.headline).toBe("30 nouveautés avec le source");
  });

  test("takes over from a run that still waited for its page when the task runs again", async () => {
    const f = await start((prompt) =>
      prompt.includes("Première") ? "```pending\n45 collecte en cours\n```" : [page("Nouveautés enfin là"), recap("Fait")].join("\n"),
    );
    const schedule = task(f, { title: "Reprise", prompt: "Première passe", cwd: folder("overtake") });
    const first = await runOnce(f, schedule.id);
    expect(f.db.listRoutineWakes()).toHaveLength(1);
    f.agent.script = () => [page("Nouveautés enfin là"), recap("Fait")].join("\n");
    const second = await runOnce(f, schedule.id);
    expect(ended(f.db.getScheduleRun(first.id)!)).toMatchObject({
      end: "unfinished",
      reportHtml: null,
      pending: { minutes: 45, note: "collecte en cours" },
    });
    expect(f.db.getScheduleRun(second.id)).toMatchObject({ end: "done" });
    expect(f.db.listRoutineWakes()).toEqual([]);
    expect(f.orch.routinePage(schedule.id)!.entries.map((entry) => entry.outcome)).toEqual(["done", "unfinished"]);
  });
});

describe("The page of a run asked for by hand", () => {
  test("wakes the session of a run that ended without its page, and refuses what cannot be asked", async () => {
    const f = await start((prompt) =>
      prompt.includes("réveille") ? [page("Nouveautés du soir"), recap("Fait")].join("\n") : "Rien pour l'instant.",
    );
    f.db.updateSettings({ routineWakes: false });
    // The daemon has been running for a few minutes: a wake trusts a Mac awake for long enough.
    f.setClock(f.clock() + 3 * MINUTE);
    const schedule = task(f, { title: "À la main", prompt: "Cherche", cwd: folder("ask") });
    const run = await runOnce(f, schedule.id);
    expect(run.end).toBe("silent");
    expect(f.orch.askRoutinePage(schedule.id, run.id)).toEqual({ ok: true });
    await until(() => f.db.getScheduleRun(run.id)?.end === "done");
    expect(f.db.getScheduleRun(run.id)?.reportHtml).toContain("Nouveautés du soir");
    expect(f.agent.prompts).toHaveLength(2);
    // A run that wrote its page, an unknown run, a run of another task: nothing is asked.
    expect(f.orch.askRoutinePage(schedule.id, run.id)).toMatchObject({ ok: false });
    expect(f.orch.askRoutinePage(schedule.id, "nope")).toMatchObject({ ok: false });
    const other = task(f, { title: "Autre", prompt: "Autre chose", cwd: folder("other") });
    expect(f.orch.askRoutinePage(other.id, run.id)).toMatchObject({ ok: false });
    expect(f.agent.prompts).toHaveLength(2);
  });

  test("is refused while the session of the run is at work", async () => {
    const f = await start(() => null);
    f.db.updateSettings({ routineWakes: false });
    const schedule = task(f, { title: "Occupée", prompt: "Tiens", cwd: folder("busy") });
    const open = await f.orch.schedules.runNow(schedule.id);
    const run = f.db.listScheduleRuns(schedule.id)[0]!;
    expect(f.orch.askRoutinePage(schedule.id, run.id)).toMatchObject({ ok: false, error: "The session of this run is at work." });
    f.agent.finish("```pending\n30 encore\n```");
    await atRest(f.db, open?.sessionId ?? null);
    expect(f.db.getScheduleRun(run.id)?.end).toBe("pending");
  });
});

describe("The routes of the page", () => {
  test("serve the page and one of its runs, decide a proposal, ask for a page, and refuse what is not theirs", async () => {
    const f = await start((prompt) =>
      prompt.includes("réveille") ? [page("Page demandée"), recap("Fait")].join("\n") : "Rien pour l'instant.",
    );
    f.db.updateSettings({ routineWakes: false });
    f.setClock(f.clock() + 3 * MINUTE);
    const schedule = task(f, { title: "Sur HTTP", prompt: "Cherche", cwd: folder("http") });
    const run = await runOnce(f, schedule.id);
    const proposal = agentProposal(f.db, schedule.id, { title: "Ajouter une figure", order: "Ajoute le total en tête de la page." });
    const daemon = f.server;

    const read = await daemon.call("GET", `/api/schedules/${schedule.id}/page`);
    expect(read.status).toBe(200);
    const body = (await read.json()) as { page: RoutinePageModel };
    expect(body.page.counts).toEqual(f.orch.routinePage(schedule.id)!.counts);
    expect(body.page.file.path).toBe(f.orch.routinePages.indexPathOf(schedule.id));
    expect(body.page.proposals.map((item) => item.id)).toEqual([proposal]);
    expect((await daemon.call("GET", "/api/schedules/nope/page")).status).toBe(404);

    const one = await daemon.call("GET", `/api/schedules/${schedule.id}/runs/${run.id}`);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { run: { entry: { id: string } } }).run.entry.id).toBe(run.id);
    expect((await daemon.call("GET", `/api/schedules/${schedule.id}/runs/nope`)).status).toBe(404);

    // A decision is read from the page of the task of the proposal.
    expect((await daemon.call("POST", `/api/schedules/${schedule.id}/proposals/${proposal}`, { decision: "later" })).status).toBe(400);
    expect((await daemon.call("POST", `/api/schedules/other-task/proposals/${proposal}`, { decision: "refuse" })).status).toBe(404);
    const refused = await daemon.call("POST", `/api/schedules/${schedule.id}/proposals/${proposal}`, { decision: "refuse" });
    expect(refused.status).toBe(200);
    expect(f.db.getScheduleProposal(proposal)?.state).toBe("refused");
    // Decided once.
    expect((await daemon.call("POST", `/api/schedules/${schedule.id}/proposals/${proposal}`, { decision: "accept" })).status).toBe(409);

    // The page of the run is asked for, and comes.
    const asked = await daemon.call("POST", `/api/schedules/${schedule.id}/runs/${run.id}/wake`);
    expect(asked.status).toBe(200);
    await until(() => f.db.getScheduleRun(run.id)?.end === "done");
    expect(f.db.getScheduleRun(run.id)?.reportHtml).toContain("Page demandée");
    expect((await daemon.call("POST", `/api/schedules/${schedule.id}/runs/${run.id}/wake`)).status).toBe(409);
    // The file of a task unknown, or never written, is not shown.
    expect((await daemon.call("POST", "/api/schedules/nope/page/reveal")).status).toBe(404);
  });
});

describe("Runs delivered before their end was kept", () => {
  test("are read once at the start of the daemon, in the transcript of their session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-routine-base-"));
    dirs.push(dir);
    const dbPath = join(dir, "daemon.sqlite");
    const routinesDir = join(dir, "routines");
    const cwd = folder("legacy");
    // A clock of its own: a wake trusts a Mac awake for long enough, so the daemon must have started a while ago.
    let clock = Date.now();
    const quiet = () => ({
      zcode: new QuietAdapter("zcode"),
      hermes: new QuietAdapter("hermes"),
      acp: new QuietAdapter("acp"),
      thinny: new QuietAdapter("thinny"),
    });
    const before = new ScriptedAdapter("claude");
    const first = new ThinnyOrchestrator({
      db: new ThinnyDatabase(dbPath),
      autoDiscoverOnInit: false,
      adapters: { claude: before, ...quiet() },
      routinesDir,
      now: () => clock,
    });
    await first.init();
    first.db.updateSettings({ specialistAgents: false });
    const schedule = first.schedules.create({
      title: "Veille du matin",
      prompt: "Cherche les nouveautés",
      agentType: "claude",
      cwd,
      timing: { kind: "daily", time: "08:00" },
    });
    const { session } = await first.createSession({ agentType: "claude", cwd, title: "Veille du matin" });

    // Three runs written as the daemon wrote them before: delivered, and never ended. The row of a
    // run carries the time of its tick, and its order is stored a moment after (4.5 s and 39 ms
    // on a real base).
    const at = (minutesAgo: number, delayMs = 0) =>
      new Date(Date.now() - 4 * HOUR + minutesAgo * MINUTE + delayMs).toISOString();
    const legacy = (id: string, launched: number, orderDelayMs: number, answer: string | null, answered: number) => {
      first.db.addScheduleRun({
        id,
        scheduleId: schedule.id,
        scheduledFor: at(launched),
        sessionId: session.id,
        status: "completed",
        error: null,
        createdAt: at(launched),
      });
      first.db.addMessage({ sessionId: session.id, role: "user", content: "Cherche les nouveautés", createdAt: at(launched, orderDelayMs) });
      if (answer !== null) {
        first.db.addMessage({ sessionId: session.id, role: "assistant", content: answer, createdAt: at(answered) });
      }
    };
    legacy("legacy-page", -180, 4_500, [page("24 nouveautés"), recap("24 nouveautés trouvées")].join("\n"), -170);
    legacy("legacy-silent", -120, 40, "La collecte tourne en arrière-plan.", -110);
    legacy("legacy-mute", -60, 0, null, -60);
    first.db.updateSession(session.id, { status: "idle" });
    await first.shutdown();

    // The daemon starts again: the three runs are read, and the page of the task written.
    const after = new ScriptedAdapter("claude");
    after.script = () => [page("Page après relance"), recap("Fait")].join("\n");
    const again = new ThinnyOrchestrator({
      db: new ThinnyDatabase(dbPath),
      autoDiscoverOnInit: false,
      adapters: { claude: after, ...quiet() },
      routinesDir,
      now: () => clock,
    });
    await again.init();
    expect(ended(again.db.getScheduleRun("legacy-page")!)).toMatchObject({ end: "done", wakes: ROUTINE_LIMITS.wakeMaxRounds });
    expect(again.db.getScheduleRun("legacy-page")?.reportHtml).toContain("24 nouveautés");
    expect(again.db.getScheduleRun("legacy-page")?.recap).toBe("- 24 nouveautés trouvées");
    expect(ended(again.db.getScheduleRun("legacy-silent")!)).toMatchObject({
      end: "silent",
      reportHtml: null,
      answer: "La collecte tourne en arrière-plan.",
      wakes: ROUTINE_LIMITS.wakeMaxRounds,
    });
    expect(again.db.getScheduleRun("legacy-mute")).toMatchObject({ end: "silent" });
    expect(again.db.listRoutineWakes()).toEqual([]);
    const model = again.routinePage(schedule.id)!;
    expect(model.counts).toEqual({ runs: 3, pages: 1, failed: 0, missed: 0, skipped: 0 });
    expect(model.state).toBe("silent");
    expect(model.current?.headline).toBe("24 nouveautés");
    expect(existsSync(join(routinesDir, schedule.id, "index.html"))).toBe(true);
    expect(existsSync(join(routinesDir, schedule.id, "runs", "legacy-page.html"))).toBe(true);

    // The page of a silent run can be asked for by hand, on the session of its run.
    clock += 3 * MINUTE;
    expect(again.askRoutinePage(schedule.id, "legacy-silent")).toEqual({ ok: true });
    await until(() => again.db.getScheduleRun("legacy-silent")?.end === "done");
    expect(again.db.getScheduleRun("legacy-silent")?.reportHtml).toContain("Page après relance");
    adapter = after;
    await again.shutdown();
  });

  test("never take the answer of an order that came long after a run without one of its own", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-routine-orphan-"));
    dirs.push(dir);
    const dbPath = join(dir, "daemon.sqlite");
    const routinesDir = join(dir, "routines");
    const adapters = {
      claude: new QuietAdapter("claude"),
      zcode: new QuietAdapter("zcode"),
      hermes: new QuietAdapter("hermes"),
      acp: new QuietAdapter("acp"),
      thinny: new QuietAdapter("thinny"),
    };
    const first = new ThinnyOrchestrator({ db: new ThinnyDatabase(dbPath), autoDiscoverOnInit: false, adapters, routinesDir });
    await first.init();
    const schedule = first.schedules.create({
      title: "Veille",
      prompt: "Surveille les dépôts",
      agentType: "claude",
      cwd: folder("orphan"),
      timing: { kind: "daily", time: "08:00" },
    });
    const { session } = await first.createSession({ agentType: "claude", cwd: folder("orphan"), title: "Veille" });
    const at = (minutes: number) => new Date(Date.now() - 4 * HOUR + minutes * MINUTE).toISOString();
    // The order of a run was not kept; ten minutes later an order typed by hand wrote its page.
    first.db.addScheduleRun({
      id: "orphan",
      scheduleId: schedule.id,
      scheduledFor: at(0),
      sessionId: session.id,
      status: "completed",
      error: null,
      createdAt: at(0),
    });
    first.db.addMessage({ sessionId: session.id, role: "user", content: "Et maintenant ?", createdAt: at(10) });
    first.db.addMessage({ sessionId: session.id, role: "assistant", content: page("Page d'après"), createdAt: at(11) });
    first.db.updateSession(session.id, { status: "idle" });
    await first.shutdown();

    const again = new ThinnyOrchestrator({ db: new ThinnyDatabase(dbPath), autoDiscoverOnInit: false, adapters, routinesDir });
    await again.init();
    expect(ended(again.db.getScheduleRun("orphan")!)).toMatchObject({ end: "silent", reportHtml: null, recap: null, answer: null });
    await again.shutdown();
  });
});

describe("Several scheduled tasks of every kind", () => {
  test("each keeps one page written again at each run, and every figure reads the same runs", async () => {
    // The simulation starts at a round minute, a day and a half before the clock of the test.
    const origin = new Date(Math.floor((Date.now() - 36 * HOUR) / MINUTE) * MINUTE);
    const seen = new Map<string, number>();
    const f = await start((prompt) => {
      if (prompt.includes("réveille cette tâche")) {
        return [page("Page après réveil"), recap("Le travail laissé en arrière-plan est lu"), GOAL_COMPLETION_MARKER].join("\n");
      }
      const key = prompt.match(/\[sim:([a-z0-9-]+)\]/)?.[1];
      if (!key) return ["Le travail suit son cours.", GOAL_COMPLETION_MARKER].join("\n");
      // A task whose session stays at work, and one that leaves its work in the background.
      if (key.endsWith("-held")) return null;
      if (key.endsWith("-wait")) return "```pending\n90 travail en arrière-plan\n```";
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      // A task that runs only when its result changes gets the same page each time.
      const steady = key.endsWith("-owc");
      const title = steady ? "Nouveautés du jour" : `Nouveautés du jour, exécution ${count}`;
      return [page(title, `<p>Nouveauté ${steady ? "unique" : count}</p>`), recap(title, "Rien à signaler"), GOAL_COMPLETION_MARKER].join("\n");
    }, { clock: origin.getTime() });
    const localClock = (at: number) => {
      const date = new Date(at);
      return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    };
    // Every timing a task can have: once, at an interval, every day, on a day of the week.
    const timings: Array<[string, ScheduleTiming]> = [
      ["once", { kind: "once", at: new Date(origin.getTime() + HOUR).toISOString() }],
      ["every", { kind: "every", everyMinutes: 6 * 60 }],
      ["daily", { kind: "daily", time: localClock(origin.getTime() + 45 * MINUTE) }],
      [
        "weekly",
        { kind: "weekly", weekdays: [weekdayIso(new Date(origin.getTime() + 26 * HOUR))], time: localClock(origin.getTime() + 26 * HOUR) },
      ],
    ];
    const cwd = folder("simulation");
    const created: ScheduleRecord[] = [];
    for (const [kind, timing] of timings) {
      for (const target of ["reuse", "new"] as const) {
        for (const goal of [null, { objective: "La page du jour est écrite" }] as const) {
          for (const steady of [false, true]) {
            const key = `${kind}-${target}${goal ? "-goal" : ""}${steady ? "-owc" : ""}`;
            created.push(
              f.orch.schedules.create({
                title: `Tâche ${key}`,
                prompt: `[sim:${key}] Cherche les nouveautés du jour.`,
                agentType: "claude",
                cwd,
                timing,
                target,
                goal: goal ?? undefined,
                onlyWhenChanged: steady,
              }),
            );
          }
        }
      }
    }
    for (const [key, target] of [["every-reuse-held", "reuse"], ["every-new-wait", "new"]] as const) {
      created.push(
        f.orch.schedules.create({
          title: `Tâche ${key}`,
          prompt: `[sim:${key}] Cherche les nouveautés du jour.`,
          agentType: "claude",
          cwd,
          timing: { kind: "every", everyMinutes: 6 * 60 },
          target,
        }),
      );
    }
    expect(created).toHaveLength(34);

    // Two days pass, half an hour at a time, as the daemon would live them: its scheduler checks
    // the tasks, its heartbeat the wakes.
    for (let step = 1; step <= 100; step += 1) {
      f.setClock(origin.getTime() + step * 30 * MINUTE);
      const due = (await f.orch.schedules.tick()) + (await f.orch.settleRoutineWakes());
      if (due > 0) await Bun.sleep(30);
    }

    const listed = f.orch.schedules.list();
    const byTitle = (key: string) => listed.find((item) => item.title === `Tâche ${key}`)!;
    const slime = f.orch.schedules.slimeRoutines();
    let pages = 0;
    for (const schedule of created) {
      const label = schedule.title;
      const record = byTitle(schedule.title.slice("Tâche ".length));
      expect(record, label).toBeDefined();
      const model = f.orch.routinePage(schedule.id)!;
      // The page reads the runs of the task: all of them while the history keeps them.
      expect(model.counts.runs, label).toBe(Math.min(record.runCount, SCHEDULE_RUNS_KEPT));
      expect(model.truncated, label).toBe(record.runCount > SCHEDULE_RUNS_KEPT);
      // One file for the task, rewritten; one file per run that wrote a page.
      const index = readFileSync(model.file.path, "utf8");
      expect(index, label).toContain(`<h1>${schedule.title}</h1>`);
      expect(index).toContain(`<dt>Exécutions</dt><dd>${model.counts.runs}</dd>`);
      expect(index).toContain(`<dt>Pages écrites</dt><dd>${model.counts.pages}</dd>`);
      const files = readdirSync(join(f.routinesDir, schedule.id, "runs"));
      expect(files.length, label).toBe(model.counts.pages);
      pages += files.length;
      for (const entry of model.entries.filter((item) => item.hasPage)) {
        expect(files, label).toContain(`${entry.id}.html`);
        expect(readFileSync(join(f.routinesDir, schedule.id, "runs", `${entry.id}.html`), "utf8"), label).toContain(entry.headline ?? "");
      }
      if (model.current) expect(index, label).toContain(model.current.headline ?? "");
      // The head reads the same runs as the page, and so does the console over HTTP.
      const figures = routineHead({ model, lang: "fr", now: f.clock() }).figures;
      expect(figures.map((figure) => figure.value), label).toEqual([
        String(model.counts.runs),
        String(model.counts.pages),
        String(model.counts.failed),
        String(model.counts.missed),
      ]);
      const read = await f.server.call("GET", `/api/schedules/${schedule.id}/page`);
      expect(read.status, label).toBe(200);
      const body = (await read.json()) as { page: RoutinePageModel };
      expect(body.page.counts, label).toEqual(model.counts);
      expect(
        body.page.entries.map((entry) => `${entry.id} ${entry.outcome} ${entry.hasPage}`).join(" | "),
        label,
      ).toBe(model.entries.map((entry) => `${entry.id} ${entry.outcome} ${entry.hasPage}`).join(" | "));
      // The Slime reads the last run as the page does.
      const item = slime.find((routine) => routine.id === schedule.id)!;
      expect(item.lastRun?.id ?? null, label).toBe(model.latest?.id ?? null);
      expect(item.lastRun?.hasReport, label).toBe(model.latest?.hasPage ?? false);
      expect(item.runCount, label).toBe(record.runCount);
      // Only the session a test holds at work still runs: nothing else is left without an end.
      expect(model.entries.filter((entry) => entry.outcome === "running"), label).toHaveLength(
        record.title === "Tâche every-reuse-held" ? 1 : 0,
      );
      // No task waits for a page the daemon would not ask for again.
      expect(model.entries.filter((entry) => entry.wakeAt !== null), label).toHaveLength(0);
    }
    expect(pages).toBeGreaterThan(100);

    for (const target of ["reuse", "new"]) {
      // A single time: one run, then the task switches itself off.
      expect(byTitle(`once-${target}`), target).toMatchObject({ runCount: 1, enabled: false, nextRunAt: null });
      // Every day: a run each morning, three in the window; on a day of the week: one; at an interval: eight.
      expect(byTitle(`daily-${target}`)?.runCount, target).toBe(3);
      expect(byTitle(`weekly-${target}`)?.runCount, target).toBe(1);
      expect(byTitle(`every-${target}`)?.runCount, target).toBe(8);
      // A task that runs only when its result changes says so from its second run.
      const steady = f.orch.routinePage(byTitle(`every-${target}-owc`).id)!;
      expect(steady.entries.map((entry) => entry.outcome), target).toEqual([
        "unchanged", "unchanged", "unchanged", "unchanged", "unchanged", "unchanged", "unchanged", "done",
      ]);
      expect(steady.counts.pages, target).toBe(8);
      expect(steady.changes?.added, target).toEqual([]);
      expect(steady.changes?.removed, target).toEqual([]);
      // The objective of a task is reached at the run that writes its page.
      const goalSession = f.db.listScheduleRuns(byTitle(`daily-${target}-goal`).id)[0]!.sessionId!;
      expect(f.db.getSessionGoal(goalSession)?.phase, target).toBe("complete");
      expect(f.orch.routinePage(byTitle(`daily-${target}-goal`).id)!.state, target).toBe("done");
    }
    // A session at work when the next occurrence comes: the occurrence is passed on, with its reason.
    const busy = f.orch.routinePage(byTitle("every-reuse-held").id)!;
    expect(busy.counts.skipped).toBe(7);
    expect(busy.entries[0]).toMatchObject({ outcome: "skipped" });
    expect(busy.entries.at(-1)).toMatchObject({ outcome: "running" });
    // Work left in the background is woken, and the page comes on the same run. The page after a
    // wake reads the same each time: from the second run on, the result is unchanged.
    const waited = f.orch.routinePage(byTitle("every-new-wait").id)!;
    expect(waited.entries.map((entry) => `${entry.outcome}:${entry.wakes}:${entry.hasPage}`).join(" ")).toBe(
      `${Array.from({ length: 7 }, () => "unchanged:1:true").join(" ")} done:1:true`,
    );
    expect(waited.counts.pages).toBe(8);
    expect(f.db.listRoutineWakes()).toEqual([]);
  });
});

describe("The links of the page of a scheduled task", () => {
  const OK_URL = "https://example.org/notes/a";
  const DEAD_URL = "https://example.org/notes/b?x=1&y=2";
  /** The same address as its anchor reads it in a page. */
  const DEAD_HREF = "https://example.org/notes/b?x=1&amp;y=2";
  const GUEST_HREF = "https://www.linkedin.com/jobs/view/7000000001";
  const LINKS = `<ul><li><a href="${OK_URL}">Note A</a></li><li><a href="${DEAD_HREF}">Note B</a></li><li><a href="${GUEST_HREF}">Annonce</a></li></ul>`;

  /** A reader that answers as told and remembers every address it was asked. */
  function reader(answer: (url: string) => number | null) {
    const asked: string[] = [];
    return {
      asked,
      read: async (url: string) => {
        asked.push(url);
        return answer(url);
      },
    };
  }

  const monitored = (f: Fixture, title: string) => task(f, { title, prompt: "Résume les nouveautés", cwd: folder("links") });

  test("are read once the page is written: one that did not answer is marked, one that cannot be read is only counted", async () => {
    const links = reader((url) => (url === DEAD_URL ? 404 : 200));
    const f = await start(() => page("Trois notes du jour", LINKS), { links: links.read });
    const schedule = monitored(f, "Veille du matin");
    const run = await runOnce(f, schedule.id);
    const path = f.orch.routinePages.indexPathOf(schedule.id);
    await until(() => readFileSync(path, "utf8").includes('data-link="dead"'));

    const written = readFileSync(path, "utf8");
    expect(written).toContain(
      `<a href="${DEAD_HREF}" data-link="dead">Note B</a><span class="rt-link-dead"> (lien qui ne répond pas)</span>`
    );
    expect(written).toContain(`<a href="${OK_URL}">Note A</a>`);
    expect(written).toContain(`<a href="${GUEST_HREF}">Annonce</a>`);
    expect(written).toMatch(/<p class="rt-meta">Liens vérifiés [^<]+ : 1 sur 3 ne répond pas, il est marqué ; 1 ne peut pas être vérifié\.<\/p>/);
    const runPage = readFileSync(join(f.routinesDir, schedule.id, "runs", `${run.id}.html`), "utf8");
    expect(runPage).toContain('data-link="dead"');
    expect(runPage).toContain("1 sur 3 ne répond pas, il est marqué ; 1 ne peut pas être vérifié.");
    // A site that refuses guests is never asked, and an address is asked as it reads in a browser.
    expect(links.asked).toEqual([OK_URL, DEAD_URL]);
    expect(f.orch.routinePage(schedule.id)!.links).toEqual({ checkedAt: expect.any(String), dead: [DEAD_HREF], unread: 1, total: 3 });
    expect(f.orch.routinePage(schedule.id)!.current?.reportHtml).toContain('data-link="dead"');
    expect(f.orch.routineRun(schedule.id, run.id)).toMatchObject({
      reportHtml: expect.stringContaining('data-link="dead"'),
      links: { dead: [DEAD_HREF], unread: 1, total: 3 },
    });
    // The run keeps the report as the agent wrote it: the marks are drawn on it, never stored over it.
    expect(f.db.listScheduleRuns(schedule.id)[0]?.reportHtml).not.toContain("data-link");
    // What was read is kept on the disk, under the address as it reads in the page.
    const kept = JSON.parse(readFileSync(join(f.routinesDir, "links.json"), "utf8"));
    const at = new Date(f.clock()).toISOString();
    expect(kept).toEqual({
      [OK_URL]: { state: "ok", at },
      [DEAD_HREF]: { state: "dead", at },
      [GUEST_HREF]: { state: "unknown", at },
    });
  });

  test("a daemon that starts again keeps what was read, asks nothing before the reading is old, then reads again", async () => {
    const links = reader((url) => (url === DEAD_URL ? 404 : 200));
    const f = await start(() => page("Trois notes du jour", LINKS), { links: links.read });
    const schedule = monitored(f, "Veille du matin");
    await runOnce(f, schedule.id);
    const path = f.orch.routinePages.indexPathOf(schedule.id);
    await until(() => readFileSync(path, "utf8").includes('data-link="dead"'));
    expect(links.asked).toHaveLength(2);

    // Another daemon on the same folder reads what the first one kept. A challenge (202) and a failure
    // (500) both say nothing: neither is a page that stands, and neither is dead.
    const later = reader((url) => (url === OK_URL ? 202 : 500));
    const again = new RoutinePages({
      db: f.db,
      dir: f.routinesDir,
      now: f.clock,
      language: () => "fr",
      emit: () => undefined,
      fetchLink: later.read,
    });
    expect(again.model(schedule.id)?.links).toEqual({ checkedAt: expect.any(String), dead: [DEAD_HREF], unread: 1, total: 3 });
    again.write(schedule.id);
    await Bun.sleep(40);
    expect(later.asked).toEqual([]);

    // Six hours later the links are old: they are read again, and the page says what was read then.
    f.setClock(f.clock() + ROUTINE_LINK_TTL_MS + MINUTE);
    again.write(schedule.id);
    await until(() => readFileSync(path, "utf8").includes("Liens de cette page non vérifiés"));
    expect(later.asked).toEqual([OK_URL, DEAD_URL]);
    const written = readFileSync(path, "utf8");
    expect(written).not.toMatch(/<a [^>]*data-link/);
    expect(written).not.toContain("rt-link-dead\">");
    expect(written).toContain("<p class=\"rt-meta\">Liens de cette page non vérifiés : 3 ne peuvent pas être vérifiés.</p>");
    expect(again.model(schedule.id)?.links).toEqual({ checkedAt: new Date(f.clock()).toISOString(), dead: [], unread: 3, total: 3 });
  });

  test("a daemon that reads no link asks none and says nothing of them", async () => {
    const f = await start(() => page("Trois notes du jour", LINKS));
    const schedule = monitored(f, "Veille du matin");
    await runOnce(f, schedule.id);
    await Bun.sleep(40);
    const written = readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8");
    expect(written).toContain(`<a href="${DEAD_HREF}">Note B</a>`);
    expect(written).not.toContain("Liens vérifiés");
    expect(existsSync(join(f.routinesDir, "links.json"))).toBe(false);
    expect(f.orch.routinePage(schedule.id)?.links).toEqual({ checkedAt: null, dead: [], unread: 3, total: 3 });
  });

  test("no more than sixty links of a task are read, those of its newest page first", async () => {
    const links = reader(() => 200);
    const many = Array.from({ length: ROUTINE_LINK_LIMIT + 10 }, (_, n) => `<li><a href="https://example.org/notes/${n}">Note ${n}</a></li>`).join("");
    const f = await start(() => page("Soixante-dix notes du jour", `<ul>${many}</ul>`), { links: links.read });
    const schedule = monitored(f, "Veille du matin");
    await runOnce(f, schedule.id);
    await until(() => readFileSync(f.orch.routinePages.indexPathOf(schedule.id), "utf8").includes("Liens vérifiés"));
    expect(links.asked).toHaveLength(ROUTINE_LINK_LIMIT);
    expect(links.asked[0]).toBe("https://example.org/notes/0");
    expect(f.orch.routinePage(schedule.id)?.links).toEqual({
      checkedAt: expect.any(String),
      dead: [],
      unread: 10,
      total: ROUTINE_LINK_LIMIT + 10,
    });
  });

  test("the reader of the daemon never asks this machine, its network, or a name that resolves nowhere", async () => {
    for (const address of ["127.0.0.1", "10.0.0.2", "192.168.1.1", "172.16.4.5", "169.254.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:192.168.1.4"]) {
      expect(localAddress(address), address).toBe(true);
    }
    for (const address of ["1.1.1.1", "8.8.8.8", "100.128.0.1", "2606:4700::1111"]) {
      expect(localAddress(address), address).toBe(false);
    }
    // A local server would answer: it is never asked.
    const served = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("Une page") });
    let hits = 0;
    served.fetch = () => {
      hits += 1;
      return new Response("Une page");
    };
    try {
      expect(await readLink(`http://127.0.0.1:${served.port}/notes/a`)).toBeNull();
      expect(await readLink(`http://localhost:${served.port}/notes/a`)).toBeNull();
      expect(await readLink(`http://box.local/admin`)).toBeNull();
      expect(await readLink(`http://example.invalid/notes/a`)).toBeNull();
      expect(hits).toBe(0);
    } finally {
      served.stop(true);
    }
  });
});
