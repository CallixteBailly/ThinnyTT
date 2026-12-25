/**
 * The journal of a project: what runs, what waits for the owner, and what was done. It is built
 * from what the base already keeps (the sessions, the scheduled tasks, the missions of the
 * assistant, the notes of the project) and from what git says about the folder of a code project.
 * A research project, or scheduled tasks alone, gets the same three lists from its sessions and
 * its tasks. The lists are built here, apart from the base and from git, which the caller reads.
 */
import type {
  ActionCounts,
  AgentType,
  AssistantFact,
  AssistantMission,
  JournalEntry,
  JournalSection,
  JournalState,
  ProjectJournal,
  ProjectRecord,
  ScheduleRecord,
  SessionRecord,
  SlimeRoutineItem,
} from "@thinnytt/shared";
import { summarizeTurnOutput } from "./adapters/types";
import type { ThinnyDatabase } from "./db";
import type { GitJournal } from "./git";

/** Entries the list of what was done holds, at the most. */
export const JOURNAL_DONE_MAX = 15;
/** Sessions whose last answer is read for their line, at the most. */
const ANSWERS_READ_MAX = 30;
/** Days a mission of the assistant stays in the journal after it ended. */
const MISSION_DAYS = 60;

/** The first line of a text. Empty when there is none. */
function firstLine(text: string | null | undefined): string {
  return (text ?? "").split("\n").find((line) => line.trim().length > 0)?.trim() ?? "";
}

/** True when a summary is only what the daemon writes when it knows nothing of a session. */
export function saysNothing(summary: string): boolean {
  const text = summary.trim();
  return text.length === 0 || /^(?:Discovered |Outcome: |Turn completed$|Running: )/i.test(text);
}

/** The name the daemon gives a session it found without one. */
function hasPlaceholderTitle(title: string): boolean {
  return /^(?:ZCode|Claude session|Hermes|Hermes session) [0-9a-f]{6,}$/i.test(title.trim());
}

/** The reason of an error as the daemon writes it, without its prefix. */
function errorReason(summary: string): string {
  return summary.trim().replace(/^(?:Error|Erreur)\s*:\s*/i, "").trim();
}

/** The line that says what a session did: the start of its last answer, else its summary. Null when neither says anything. */
export function doneLine(summary: string, answer: string | null): string | null {
  const line = summarizeTurnOutput(answer ?? "", 160);
  if (line && line.trim().length > 0 && !/^(?:Turn completed|No result received)/i.test(line.trim())) {
    return line;
  }
  return saysNothing(summary) ? null : summary.trim();
}

/** How long a failure waits for the owner in the list of what waits. Past that, it is history. */
export const FAILURE_PENDING_MS = 24 * 60 * 60 * 1000;

/**
 * True while a failure is recent enough to be acted on. One without a date is kept there: a missing
 * date is no reason to hide it.
 */
export function failureIsPending(at: string | null | undefined, now: Date): boolean {
  const time = at ? Date.parse(at) : Number.NaN;
  return !Number.isFinite(time) || now.getTime() - time <= FAILURE_PENDING_MS;
}

/**
 * The list a session goes to, and how it stands there. A failure waits for the owner a day, then
 * joins what was done with its reason: nobody relaunches the quota failure of a week ago.
 * An archived one is left out by the caller.
 */
export function sessionPlace(
  session: Pick<SessionRecord, "status" | "lastActivityAt" | "updatedAt" | "createdAt">,
  now: Date,
): {
  section: JournalSection;
  state: JournalState;
} {
  if (session.status === "running") return { section: "running", state: "running" };
  if (session.status === "waiting_approval") return { section: "waiting", state: "waiting" };
  if (session.status === "error") {
    const at = session.lastActivityAt ?? session.updatedAt ?? session.createdAt;
    return { section: failureIsPending(at, now) ? "waiting" : "done", state: "failed" };
  }
  return { section: "done", state: "done" };
}

function entry(input: {
  id: string;
  kind: JournalEntry["kind"];
  section: JournalSection;
  state: JournalState;
  title: string;
  detail: string | null;
  at: string;
  agentType: AgentType | null;
  sessionId: string | null;
  nextAt?: string | null;
  git?: JournalEntry["git"];
}): JournalEntry {
  return {
    id: input.id,
    kind: input.kind,
    section: input.section,
    state: input.state,
    title: input.title,
    detail: input.detail,
    at: input.at,
    agentType: input.agentType,
    sessionId: input.sessionId,
    nextAt: input.nextAt ?? null,
    ...(input.git ? { git: input.git } : {}),
  };
}

/** One scheduled task, placed by how its last run ended. */
export function scheduleEntry(schedule: ScheduleRecord, routine: SlimeRoutineItem): JournalEntry {
  const last = routine.lastRun;
  const base = {
    id: `schedule:${schedule.id}`,
    kind: "schedule" as const,
    title: schedule.title,
    at: last?.launchedAt ?? schedule.updatedAt,
    agentType: schedule.agentType,
    sessionId: last?.sessionId ?? null,
  };
  // A one-time task that ran is over, not waiting: it switches off because it has no occurrence left.
  if (!schedule.enabled && !(schedule.timing.kind === "once" && last)) {
    return entry({
      ...base,
      section: "waiting",
      state: "paused",
      detail: last?.headline ?? last?.summary ?? null,
    });
  }
  if (!last) {
    return entry({ ...base, section: "waiting", state: "next", detail: null, nextAt: schedule.nextRunAt });
  }
  switch (last.outcome) {
    case "running":
      return entry({
        ...base,
        section: "running",
        state: "running",
        detail: last.summary,
        nextAt: schedule.nextRunAt,
      });
    case "waiting":
      return entry({ ...base, section: "waiting", state: "waiting", detail: null, nextAt: schedule.nextRunAt });
    case "failed":
      return entry({
        ...base,
        section: "waiting",
        state: "failed",
        detail: last.error ?? last.summary,
        nextAt: schedule.nextRunAt,
      });
    case "missed":
      return entry({
        ...base,
        section: "waiting",
        state: "missed",
        detail: last.error,
        nextAt: schedule.nextRunAt,
      });
    case "skipped":
      return entry({
        ...base,
        section: "waiting",
        state: "skipped",
        detail: last.error,
        nextAt: schedule.nextRunAt,
      });
    default:
      return entry({
        ...base,
        section: "done",
        state: "done",
        detail: last.headline ?? last.summary,
        nextAt: schedule.nextRunAt,
      });
  }
}

/** The step a mission is on: the one running, else the next one, else the last one. */
function currentStep(mission: AssistantMission) {
  const steps = mission.steps;
  return (
    steps.find((step) => step.status === "running") ??
    steps.find((step) => step.status === "pending") ??
    steps[steps.length - 1] ??
    null
  );
}

/** One mission of the assistant, when it is about this project. Null when it is not, or when it was stopped. */
export function missionEntry(
  mission: AssistantMission,
  sessionIds: ReadonlySet<string>,
  projectPath: string | null,
  now: Date,
): JournalEntry | null {
  const belongs = mission.steps.some(
    (step) =>
      (step.sessionId !== null && sessionIds.has(step.sessionId)) ||
      (projectPath !== null && step.projectPath === projectPath),
  );
  if (!belongs || mission.status === "stopped") return null;
  const step = currentStep(mission);
  const base = {
    id: `mission:${mission.id}`,
    kind: "mission" as const,
    title: mission.goal,
    at: mission.updatedAt,
    agentType: step?.agentType ?? null,
    sessionId: step?.sessionId ?? null,
  };
  const summary = firstLine(mission.summary);
  switch (mission.status) {
    case "planning":
    case "running":
      return entry({ ...base, section: "running", state: "running", detail: step?.title ?? null });
    case "waiting_human":
      return entry({ ...base, section: "waiting", state: "waiting", detail: summary || null });
    case "failed":
      // A failure waits for the owner a day, as that of a session does, then it is history.
      return entry({
        ...base,
        section: failureIsPending(mission.updatedAt, now) ? "waiting" : "done",
        state: "failed",
        detail: summary || null,
      });
    default: {
      const age = now.getTime() - Date.parse(mission.updatedAt);
      if (Number.isFinite(age) && age > MISSION_DAYS * 24 * 60 * 60 * 1000) return null;
      return entry({ ...base, section: "done", state: "done", detail: summary || null });
    }
  }
}

/** What git says, as entries: uncommitted work runs, commits to push wait, commits were done. */
export function gitEntries(git: GitJournal | null): JournalEntry[] {
  if (!git) return [];
  const entries: JournalEntry[] = [];
  if (git.modified + git.added + git.deleted > 0) {
    entries.push(
      entry({
        id: "git:changes",
        kind: "git",
        section: "running",
        state: "running",
        title: "",
        detail: null,
        at: "",
        agentType: null,
        sessionId: null,
        git: {
          type: "changes",
          modified: git.modified,
          added: git.added,
          deleted: git.deleted,
          branch: git.branch,
        },
      }),
    );
  }
  if (git.ahead > 0) {
    entries.push(
      entry({
        id: "git:ahead",
        kind: "git",
        section: "waiting",
        state: "next",
        title: "",
        detail: null,
        at: "",
        agentType: null,
        sessionId: null,
        git: { type: "ahead", count: git.ahead },
      }),
    );
  }
  for (const commit of git.commits) {
    entries.push(
      entry({
        id: `commit:${commit.hash}`,
        kind: "git",
        section: "done",
        state: "done",
        title: commit.subject,
        detail: commit.author,
        at: commit.at,
        agentType: null,
        sessionId: null,
        git: { type: "commit", hash: commit.hash, subject: commit.subject, author: commit.author },
      }),
    );
  }
  return entries;
}

/** A folder is inside a project, or is the project. */
export function pathIsIn(folder: string | null, projectPath: string): boolean {
  if (!folder) return false;
  const root = projectPath.replace(/\/+$/, "");
  const inner = folder.replace(/\/+$/, "");
  return inner === root || inner.startsWith(`${root}/`);
}

/** Whether a scheduled task belongs to a project: by its project, else by the folder it runs in. */
export function scheduleBelongsTo(schedule: ScheduleRecord, project: ProjectRecord): boolean {
  if (schedule.projectId) return schedule.projectId === project.id;
  return pathIsIn(schedule.cwd, project.path);
}

/** What the journal is built from. */
export interface JournalSources {
  /** Every session of the project, the archived ones included: they place the missions, and are left out of the lists. */
  sessions: SessionRecord[];
  schedules: ScheduleRecord[];
  /** The scheduled tasks, each with how its last run ended. */
  routines: SlimeRoutineItem[];
  missions: AssistantMission[];
  /** The notes kept in the memory of the project. */
  facts: AssistantFact[];
  /** How many actions the project holds in each column. */
  actions?: ActionCounts;
  git: GitJournal | null;
  now: Date;
}

/** What is read on demand while the journal is built. */
export interface JournalReads {
  /** The last answer of a session, when the base holds one. */
  answerOf: (sessionId: string) => string | null;
  /** The session a message belongs to, when the base holds it. */
  sessionOfMessage: (messageId: string) => string | null;
}

const byNewest = (a: JournalEntry, b: JournalEntry) => b.at.localeCompare(a.at);
/** The newest first, and what git says after the rest: it has no date of its own. */
const byNewestGitLast = (a: JournalEntry, b: JournalEntry) =>
  Number(a.kind === "git") - Number(b.kind === "git") || byNewest(a, b);
/** In the list of what waits, the order of the Simple list: what waits for an approval, then the failures, then what waits on its own. */
const WAITING_RANK: Record<JournalState, number> = {
  waiting: 0,
  failed: 1,
  missed: 2,
  skipped: 3,
  paused: 4,
  next: 5,
  running: 6,
  done: 7,
};
const byUrgency = (a: JournalEntry, b: JournalEntry) =>
  Number(a.kind === "git") - Number(b.kind === "git") || WAITING_RANK[a.state] - WAITING_RANK[b.state] || byNewest(a, b);

/** The three lists of the journal. */
export function buildProjectJournal(
  project: ProjectRecord,
  sources: JournalSources,
  reads: JournalReads,
): ProjectJournal {
  const { now } = sources;
  const all: JournalEntry[] = [];
  const bySession = new Map<string, JournalEntry>();
  const unanswered: string[] = [];

  for (const session of sources.sessions) {
    if (session.status === "archived" || session.archivedAt !== null) continue;
    const { section, state } = sessionPlace(session, now);
    const title = session.title.trim();
    let detail: string | null = null;
    if (state === "failed") {
      detail = errorReason(session.lastSummary) || null;
    } else if (state === "running") {
      detail =
        firstLine(session.progressText) ||
        (saysNothing(session.lastSummary) ? null : session.lastSummary.trim());
    } else if (state === "done" && !saysNothing(session.lastSummary)) {
      detail = session.lastSummary.trim();
    }
    const item = entry({
      id: `session:${session.id}`,
      kind: "session",
      section,
      state,
      title,
      detail,
      at: session.lastActivityAt ?? session.updatedAt ?? session.createdAt,
      agentType: session.agentType,
      sessionId: session.id,
    });
    // A finished session that says nothing yet may have its answer in the base.
    if (state === "done" && detail === null) unanswered.push(session.id);
    all.push(item);
    bySession.set(session.id, item);
  }

  // The newest of those are read; a session that still says nothing, and has no name of its own, is left out.
  const named = (id: string) => {
    const item = bySession.get(id);
    return item !== undefined && !hasPlaceholderTitle(item.title);
  };
  const candidates = unanswered
    .map((id) => bySession.get(id)!)
    .filter((item) => named(item.sessionId!))
    .sort(byNewest)
    .slice(0, ANSWERS_READ_MAX);
  for (const item of candidates) {
    item.detail = doneLine("", reads.answerOf(item.sessionId!));
  }
  for (let index = all.length - 1; index >= 0; index -= 1) {
    const item = all[index]!;
    if (item.kind === "session" && item.state === "done" && item.detail === null && !named(item.sessionId!)) {
      all.splice(index, 1);
      bySession.delete(item.sessionId!);
    }
  }

  const sessionIds = new Set(sources.sessions.map((session) => session.id));
  const routines = new Map(sources.routines.map((routine) => [routine.id, routine]));
  for (const schedule of sources.schedules) {
    if (!scheduleBelongsTo(schedule, project)) continue;
    const routine = routines.get(schedule.id);
    // A task the daemon lists without its routine is shown waiting for its first run.
    all.push(
      routine
        ? scheduleEntry(schedule, routine)
        : scheduleEntry(schedule, {
            id: schedule.id,
            title: schedule.title,
            enabled: schedule.enabled,
            timing: schedule.timing,
            nextRunAt: schedule.nextRunAt,
            lastRunAt: schedule.lastRunAt,
            runCount: schedule.runCount,
            lastRun: null,
          }),
    );
  }
  for (const mission of sources.missions) {
    const item = missionEntry(mission, sessionIds, project.path, now);
    if (item) all.push(item);
  }
  all.push(...gitEntries(sources.git));

  // A note the memory kept from a session is linked to its line: only the turns that taught
  // something left one, so a session that has none shows none.
  for (const fact of sources.facts) {
    if (fact.source !== "auto" || !fact.sourceMessageId) continue;
    const item = bySession.get(reads.sessionOfMessage(fact.sourceMessageId) ?? "");
    if (!item) continue;
    item.notes = [...(item.notes ?? []), fact.text];
  }

  const done = all.filter((item) => item.section === "done").sort(byNewest);
  const shown = done.slice(0, JOURNAL_DONE_MAX);
  // The last commit of a code project stays in sight: a few days of sessions would bury it otherwise.
  const lastCommit = done.find((item) => item.git?.type === "commit");
  if (lastCommit && !shown.includes(lastCommit)) shown[shown.length - 1] = lastCommit;
  return {
    projectId: project.id,
    generatedAt: now.toISOString(),
    running: all.filter((item) => item.section === "running").sort(byNewestGitLast),
    waiting: all.filter((item) => item.section === "waiting").sort(byUrgency),
    done: shown.sort(byNewest),
    moreDone: Math.max(0, done.length - JOURNAL_DONE_MAX),
    memoryNotes: sources.facts.length,
    actions: sources.actions,
    git: sources.git !== null,
  };
}

/** What the reader needs from the base. */
export type JournalDatabase = Pick<
  ThinnyDatabase,
  "listSessions" | "lastAssistantAnswer" | "listAssistantFacts" | "listMissions" | "listSchedules" | "sessionIdsOfMessages"
>;

/**
 * The journal of one project, read from the base and from the folder of the project. The folder
 * is asked to git only when it is there and is a repository; without it the lists come from the
 * sessions and the tasks alone.
 */
export async function readProjectJournal(input: {
  project: ProjectRecord;
  db: JournalDatabase;
  /** The scheduled tasks with how their last run ended. */
  routines: () => SlimeRoutineItem[];
  git: (cwd: string, now: Date) => Promise<GitJournal | null>;
  /** How many actions the project holds in each column. */
  actions?: () => ActionCounts;
  now?: Date;
}): Promise<ProjectJournal> {
  const now = input.now ?? new Date();
  const { project, db } = input;
  const facts = db.listAssistantFacts(200, { projectId: project.id, now });
  const messageIds = facts
    .map((fact) => fact.sourceMessageId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  const owners = db.sessionIdsOfMessages(messageIds);
  const git = project.path ? await input.git(project.path, now) : null;
  return buildProjectJournal(
    project,
    {
      sessions: db.listSessions({ projectId: project.id }),
      schedules: db.listSchedules(),
      routines: input.routines(),
      missions: db.listMissions(100),
      facts,
      actions: input.actions?.(),
      git,
      now,
    },
    {
      answerOf: (sessionId) => db.lastAssistantAnswer(sessionId),
      sessionOfMessage: (messageId) => owners.get(messageId) ?? null,
    },
  );
}
