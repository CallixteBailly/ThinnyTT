import {
  isSessionVisibleInSlime,
  plainExcerpt,
  type AgentType,
  type ProjectRecord,
  type SessionStatus,
} from "@thinnytt/shared";
import type { UiSession } from "./api";
import { failureLine } from "./failureLine";
import { STATUS_LABELS, tr, type UiLang } from "./i18n";
import { ntr } from "./nodStrings";

export const NO_PROJECT_KEY = "__no_project__";

/** The last moment something happened in a project, in milliseconds since the epoch: its activity when the daemon gives it, else the last change of its record. Zero when neither reads. */
export function projectActivityMs(project: Pick<ProjectRecord, "lastActivityAt" | "updatedAt">): number {
  const activity = project.lastActivityAt ? Date.parse(project.lastActivityAt) : Number.NaN;
  if (!Number.isNaN(activity)) return activity;
  const updated = Date.parse(project.updatedAt);
  return Number.isNaN(updated) ? 0 : updated;
}

/** The projects by what happened in them last, the most recent first; two of the same moment by their name. */
export function projectsByActivity<T extends Pick<ProjectRecord, "lastActivityAt" | "updatedAt" | "name">>(
  projects: readonly T[],
): T[] {
  return [...projects].sort((a, b) => {
    const diff = projectActivityMs(b) - projectActivityMs(a);
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

const IDLE_MINUTE = 60_000;
const IDLE_HOUR = 60 * IDLE_MINUTE;
const IDLE_DAY = 24 * IDLE_HOUR;

/**
 * How long a project stayed without anything happening in it, the way the list of the projects
 * says it: under a minute, then minutes, hours, days, weeks, and past that the date of its last
 * activity. A project without a readable moment says nothing.
 */
export function idleLine(activityMs: number, lang: UiLang, nowMs = Date.now()): string {
  if (!(activityMs > 0)) return "";
  const idle = Math.max(0, nowMs - activityMs);
  if (idle < IDLE_MINUTE) return ntr(lang, "projectsIdle", { since: ntr(lang, "projectsIdleUnderMinute") });
  if (idle < IDLE_HOUR) return ntr(lang, "projectsIdle", { since: ntr(lang, "projectsIdleMinutes", { n: Math.floor(idle / IDLE_MINUTE) }) });
  if (idle < IDLE_DAY) return ntr(lang, "projectsIdle", { since: ntr(lang, "projectsIdleHours", { n: Math.floor(idle / IDLE_HOUR) }) });
  const days = Math.floor(idle / IDLE_DAY);
  if (days < 7) return ntr(lang, "projectsIdle", { since: ntr(lang, days === 1 ? "projectsIdleDayOne" : "projectsIdleDays", { n: days }) });
  if (days < 45) return ntr(lang, "projectsIdle", { since: ntr(lang, "projectsIdleWeeks", { n: Math.floor(days / 7) }) });
  const date = new Date(activityMs).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
  return ntr(lang, "projectsIdleSince", { date });
}

// The daemon stores this literal as the project name of sessions that belong to no project.
// The UI recognises it and shows the translated label instead of the English words.
const NO_PROJECT_SENTINELS = new Set(["no project", "__no_project__"]);

function isNoProjectName(name: string | null | undefined): boolean {
  const trimmed = (name ?? "").trim().toLowerCase();
  return trimmed.length === 0 || NO_PROJECT_SENTINELS.has(trimmed);
}

/** Display name of the synthetic "no project" group, in the current language. */
export function noProjectLabel(lang: UiLang): string {
  return tr(lang, "noProject");
}

/** Display name of a project group; resolves the "no project" group per language. */
export function projectGroupDisplayName(group: ProjectGroup, lang: UiLang): string {
  if (group.key === NO_PROJECT_KEY || isNoProjectName(group.name)) {
    return tr(lang, "noProject");
  }
  return group.name;
}

export const AGENT_LABELS: Record<AgentType, string> = {
  thinny: "ThinnyTT",
  claude: "Claude",
  zcode: "ZCode",
  hermes: "Hermes",
  acp: "ACP",
  codex: "Codex",
};

export const STATUS_DOT: Record<SessionStatus, string> = {
  running: "dot dot-ok",
  waiting_approval: "dot dot-warn",
  error: "dot dot-err",
  completed: "dot dot-accent",
  idle: "dot dot-idle",
  archived: "dot dot-idle",
};

/** Displayed status label, translated. STATUS_LABELS maps a status to a dict key. */
export function statusLabel(lang: UiLang, status: SessionStatus): string {
  return tr(lang, STATUS_LABELS[status]);
}

export interface ProjectGroup {
  key: string;
  project: ProjectRecord | null;
  name: string;
  path: string | null;
  gitBranch: string | null;
  openSessions: UiSession[];
  allSessions: UiSession[];
  runningCount: number;
  errorCount: number;
  latestOpenActivityMs: number;
}

function normalizePath(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (trimmed.length <= 1) return trimmed;
  return trimmed.replace(/\/+$/, "");
}

export function getSessionActivityIso(session: UiSession): string {
  return session.lastActivityAt || session.updatedAt || session.createdAt;
}

export function getSessionActivityMs(session: UiSession): number {
  const iso = getSessionActivityIso(session);
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function latestStreamLine(streamingText?: string): string {
  if (!streamingText) return "";
  const lines = streamingText.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const cleaned = lines[i]?.trim();
    if (cleaned) return cleaned;
  }
  return "";
}

/**
 * What the daemon writes itself at the head of a text, in English whatever the language, said
 * here in French. The last three of the first block are the bare fallbacks of a turn of the
 * built-in agent; each one matches to the end of the word, so a longer word that starts with
 * the same letters ("Turn completely") is never cut.
 */
const FRENCH_HEADS: [RegExp, string][] = [
  [/^Error:\s*/, "Erreur : "],
  [/^Running:\s*/, "En cours : "],
  [/^Interrupted:\s*/, "Interrompu : "],
  [/^Turn completed(?=$|[^A-Za-z])/, "Tour terminé"],
  [/^Turn failed(?=$|[^A-Za-z])/, "Tour en échec"],
  [/^Turn cancelled(?=$|[^A-Za-z])/, "Tour annulé"],
  [/^ZCode not available \(node=missing, /, "ZCode est introuvable (node absent, "],
  [/^ZCode not available \(/, "ZCode est introuvable ("],
  [/^(Claude Code|Hermes) binary '(.+?)' not found in PATH/, "$1 est introuvable : $2 absent du PATH"],
];

/** A text of the daemon or of an agent, its head alone said in the language of the console. */
export function agentWords(text: string, lang?: UiLang): string {
  if (lang !== "fr") return text;
  return FRENCH_HEADS.reduce((line, [head, words]) => line.replace(head, words), text);
}

/**
 * A text written by an agent, as one plain line of the console: its head said in the language
 * of the console (see `agentWords`), then the words of the agent, without the marks of its
 * Markdown (a line of a list carries words, not marks) and without its emoji.
 */
export function agentLine(text: string | null | undefined, lang?: UiLang): string {
  return agentWords(plainExcerpt(text ?? ""), lang);
}

/** The summary the daemon keeps for a session, as one plain line of the console (see `agentLine`). */
export function sessionSummaryLine(session: Pick<UiSession, "lastSummary">, lang?: UiLang): string {
  return agentLine(session.lastSummary, lang);
}

export function getSessionPreviewText(
  session: UiSession,
  streamingText?: string,
  lang?: UiLang
): { text: string; isLive: boolean } {
  if (session.status === "running") {
    const progress = session.progressText?.trim();
    if (progress) {
      return { text: progress, isLive: true };
    }
    const streamLine = latestStreamLine(streamingText);
    if (streamLine) {
      return { text: streamLine, isLive: true };
    }
    const fallbackSummary = sessionSummaryLine(session, lang);
    if (fallbackSummary) {
      return { text: fallbackSummary, isLive: false };
    }
    return { text: "", isLive: false };
  }

  // A session in error says the cause the daemon read, when it read one.
  const cause = lang ? failureLine(session, lang) : null;
  if (cause) return { text: cause, isLive: false };

  return {
    text: sessionSummaryLine(session, lang),
    isLive: false,
  };
}

export function formatRelativeTime(
  iso: string | null | undefined,
  lang: UiLang,
  nowMs = Date.now()
): string {
  if (!iso) return "-";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "-";
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 45) return tr(lang, "justNow");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return tr(lang, "minutesAgo", { n: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return tr(lang, "hoursAgo", { n: diffHr });
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return tr(lang, "daysAgo", { n: diffDay });
  return new Date(ms).toLocaleDateString();
}

/** States that need the reader come first: running, then waiting for approval, then error. */
function openRank(status: SessionStatus): number {
  if (status === "running") return 0;
  if (status === "waiting_approval") return 1;
  if (status === "error") return 2;
  return 3;
}

function compareOpenSessions(a: UiSession, b: UiSession): number {
  const rankDiff = openRank(a.status) - openRank(b.status);
  if (rankDiff !== 0) return rankDiff;
  const diff = getSessionActivityMs(b) - getSessionActivityMs(a);
  if (diff !== 0) return diff;
  return (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" });
}

function compareAllSessions(a: UiSession, b: UiSession): number {
  const aOpen = isSessionVisibleInSlime(a) ? 1 : 0;
  const bOpen = isSessionVisibleInSlime(b) ? 1 : 0;
  if (aOpen !== bOpen) return bOpen - aOpen;
  if (aOpen === 1) return compareOpenSessions(a, b);
  return getSessionActivityMs(b) - getSessionActivityMs(a);
}

export function buildProjectGroups(
  projects: ProjectRecord[],
  sessions: UiSession[],
  branchBySession?: Record<string, string | null>
): ProjectGroup[] {
  const byId = new Map<string, ProjectRecord>();
  const byPath = new Map<string, ProjectRecord>();
  const byLowerName = new Map<string, ProjectRecord | null>();
  const groups = new Map<string, ProjectGroup>();

  for (const project of projects) {
    byId.set(project.id, project);
    const norm = normalizePath(project.path);
    if (norm && !byPath.has(norm)) {
      byPath.set(norm, project);
    }
    const lowerName = project.name.trim().toLowerCase();
    if (lowerName) {
      if (byLowerName.has(lowerName)) {
        byLowerName.set(lowerName, null);
      } else {
        byLowerName.set(lowerName, project);
      }
    }

    groups.set(project.id, {
      key: project.id,
      project,
      name: project.name,
      path: project.path,
      gitBranch: project.gitBranch ?? null,
      openSessions: [],
      allSessions: [],
      runningCount: 0,
      errorCount: 0,
      latestOpenActivityMs: 0,
    });
  }

  for (const session of sessions) {
    let key: string;
    let fallbackName: string;

    if (session.projectId && byId.has(session.projectId)) {
      key = session.projectId;
      fallbackName = byId.get(session.projectId)!.name;
    } else if (session.projectId) {
      key = `id:${session.projectId}`;
      fallbackName = session.projectName?.trim() || "";
    } else {
      const normCwd = normalizePath(session.cwd);
      const matchedByPath = normCwd ? byPath.get(normCwd) : undefined;
      const trimmedName = session.projectName?.trim() || "";
      const matchedByName = trimmedName ? byLowerName.get(trimmedName.toLowerCase()) ?? undefined : undefined;

      if (matchedByPath) {
        key = matchedByPath.id;
        fallbackName = matchedByPath.name;
      } else if (matchedByName) {
        key = matchedByName.id;
        fallbackName = matchedByName.name;
      } else if (trimmedName && !isNoProjectName(trimmedName)) {
        key = `name:${trimmedName.toLowerCase()}`;
        fallbackName = trimmedName;
      } else {
        key = NO_PROJECT_KEY;
        fallbackName = "";
      }
    }

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        project: null,
        name: fallbackName,
        path: key === NO_PROJECT_KEY ? null : session.cwd || null,
        gitBranch: null,
        openSessions: [],
        allSessions: [],
        runningCount: 0,
        errorCount: 0,
        latestOpenActivityMs: 0,
      };
      groups.set(key, group);
    }

    group.allSessions.push(session);
    if (!group.path && session.cwd && key !== NO_PROJECT_KEY) {
      group.path = session.cwd;
    }
    if (!group.gitBranch && branchBySession?.[session.id]) {
      group.gitBranch = branchBySession[session.id] ?? null;
    }

    if (isSessionVisibleInSlime(session)) {
      group.openSessions.push(session);
      if (session.status === "running") {
        group.runningCount += 1;
      }
      if (session.status === "error") {
        group.errorCount += 1;
      }
      const actMs = getSessionActivityMs(session);
      if (actMs > group.latestOpenActivityMs) {
        group.latestOpenActivityMs = actMs;
      }
    }
  }

  const result = Array.from(groups.values());
  for (const group of result) {
    group.openSessions.sort(compareOpenSessions);
    group.allSessions.sort(compareAllSessions);
  }

  result.sort((a, b) => {
    const aHasRunning = a.runningCount > 0 ? 1 : 0;
    const bHasRunning = b.runningCount > 0 ? 1 : 0;
    if (aHasRunning !== bHasRunning) return bHasRunning - aHasRunning;

    if (a.latestOpenActivityMs !== b.latestOpenActivityMs) {
      return b.latestOpenActivityMs - a.latestOpenActivityMs;
    }

    if (a.key === NO_PROJECT_KEY && b.key !== NO_PROJECT_KEY) return 1;
    if (b.key === NO_PROJECT_KEY && a.key !== NO_PROJECT_KEY) return -1;

    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  return result;
}
