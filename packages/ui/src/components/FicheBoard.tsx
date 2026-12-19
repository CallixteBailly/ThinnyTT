import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ApprovalRequest, SessionMessage, SessionStatus } from "@thinnytt/shared";
import type { UiSession } from "../api";
import { getSessionActivityMs, projectGroupDisplayName, type ProjectGroup } from "../projectUtils";
import { useT, type TKey, type UiLang } from "../i18n";
import { useDotPulse } from "../elementMotion";
import { SessionFiche } from "./SessionFiche";

/** What the deck shows: everything, or the sessions in one state. */
export type FicheFilter = "all" | "waiting" | "failed" | "running" | "completed" | "idle";

const FILTERS: readonly FicheFilter[] = ["all", "waiting", "failed", "running", "completed", "idle"];

const FILTER_KEYS: Record<FicheFilter, TKey> = {
  all: "filterAll",
  waiting: "listWaiting",
  failed: "listFailed",
  running: "listRunning",
  completed: "filterCompleted",
  idle: "filterIdle",
};

type FicheState = Exclude<FicheFilter, "all">;

/** The filter a session answers to. */
export function ficheFilterOf(status: SessionStatus): FicheState {
  switch (status) {
    case "waiting_approval":
      return "waiting";
    case "error":
      return "failed";
    case "running":
      return "running";
    case "completed":
      return "completed";
    default:
      return "idle";
  }
}

const RANK: Record<FicheState, number> = { waiting: 0, failed: 1, running: 2, completed: 3, idle: 4 };

/** What needs the reader first, then what runs, what is finished, what is idle; the most recent first inside each state. */
export function orderFiches(sessions: UiSession[]): UiSession[] {
  return sessions
    .slice()
    .sort(
      (a, b) =>
        RANK[ficheFilterOf(a.status)] - RANK[ficheFilterOf(b.status)] ||
        getSessionActivityMs(b) - getSessionActivityMs(a)
    );
}

export function countByFilter(sessions: UiSession[]): Record<FicheFilter, number> {
  const counts: Record<FicheFilter, number> = {
    all: sessions.length,
    waiting: 0,
    failed: 0,
    running: 0,
    completed: 0,
    idle: 0,
  };
  for (const session of sessions) counts[ficheFilterOf(session.status)] += 1;
  return counts;
}

export interface FicheGroup {
  key: string;
  name: string;
  sessions: UiSession[];
}

/** The fiches grouped by project, in the order of the session list. A project with nothing to
 *  show under the filter is left out. Without any project the fiches come in one group. */
export function groupFiches(
  sessions: UiSession[],
  projectGroups: ProjectGroup[],
  filter: FicheFilter,
  lang: UiLang
): FicheGroup[] {
  const shown = new Set(
    sessions
      .filter((session) => filter === "all" || ficheFilterOf(session.status) === filter)
      .map((session) => session.id)
  );
  if (projectGroups.length === 0) {
    const rest = sessions.filter((session) => shown.has(session.id));
    return rest.length > 0 ? [{ key: "all", name: "", sessions: orderFiches(rest) }] : [];
  }
  return projectGroups
    .map((group) => ({
      key: group.key,
      name: projectGroupDisplayName(group, lang),
      sessions: orderFiches(group.openSessions.filter((session) => shown.has(session.id))),
    }))
    .filter((group) => group.sessions.length > 0);
}

export interface FicheBoardProps {
  /** The open sessions in view: every project, or the one picked in the rail. */
  sessions: UiSession[];
  /** The projects to group by. One entry when a project is picked in the rail. */
  projectGroups: ProjectGroup[];
  /** False when the header of the centre already names the project. */
  showProjectHeads: boolean;
  approvals: ApprovalRequest[];
  streamBySession: Record<string, string>;
  messagesBySession: Record<string, SessionMessage[]>;
  lang: UiLang;
  retryingSessions: Record<string, boolean>;
  onSelectSession: (sessionId: string) => void;
  onRetrySession: (sessionId: string) => void | Promise<void>;
  onCloseSession: (sessionId: string) => void | Promise<void>;
  onArchiveSession: (sessionId: string) => void | Promise<void>;
}

/** The figures of the fiches follow the clock while the deck is shown. */
const CLOCK_TICK_MS = 30_000;

/** The Advanced dashboard: filter chips, then one fiche per session grouped by project. */
export const FicheBoard: React.FC<FicheBoardProps> = ({
  sessions,
  projectGroups,
  showProjectHeads,
  approvals,
  streamBySession,
  messagesBySession,
  lang,
  retryingSessions,
  onSelectSession,
  onRetrySession,
  onCloseSession,
  onArchiveSession,
}) => {
  const t = useT();
  const [filter, setFilter] = useState<FicheFilter>("all");
  const [now, setNow] = useState(() => Date.now());
  const deckRef = useRef<HTMLDivElement | null>(null);

  // The dot of a fiche announces the change of state of its session.
  useDotPulse(deckRef);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const counts = useMemo(() => countByFilter(sessions), [sessions]);
  const groups = useMemo(
    () => groupFiches(sessions, projectGroups, filter, lang),
    [sessions, projectGroups, filter, lang]
  );

  return (
    <div className="deck" ref={deckRef}>
      <div className="deck-col">
        <div className="deck-filters">
          {FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              className={`filter${filter === item ? " is-on" : ""}`}
              aria-pressed={filter === item}
              onClick={() => setFilter(item)}
            >
              {t(FILTER_KEYS[item])}
              <em>{counts[item]}</em>
            </button>
          ))}
        </div>

        {groups.length === 0 ? (
          <p className="deck-empty">{t("deckEmpty")}</p>
        ) : (
          groups.map((group) => (
            <div key={group.key} className="deck-group">
              {showProjectHeads && group.name && (
                <h2 className="deck-group-head">
                  <b title={group.name}>{group.name}</b>
                  <span>{group.sessions.length}</span>
                </h2>
              )}
              {group.sessions.map((session) => {
                const hasLoadedMessages = Object.prototype.hasOwnProperty.call(
                  messagesBySession,
                  session.id
                );
                return (
                  <SessionFiche
                    key={session.id}
                    session={session}
                    now={now}
                    streamText={streamBySession[session.id] ?? ""}
                    lang={lang}
                    retrying={Boolean(retryingSessions[session.id])}
                    messageCount={
                      hasLoadedMessages ? messagesBySession[session.id]?.length : undefined
                    }
                    approvalTool={
                      approvals.find(
                        (item) => item.sessionId === session.id && item.status === "pending"
                      )?.toolName ?? null
                    }
                    onSelectSession={onSelectSession}
                    onRetrySession={onRetrySession}
                    onCloseSession={onCloseSession}
                    onArchiveSession={onArchiveSession}
                  />
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
