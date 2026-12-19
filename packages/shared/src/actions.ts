/**
 * An action of a project: a thing to do, planned by hand or by voice, that follows its session
 * once launched. Pure functions only: the daemon keeps them, the console shows them.
 */
import type { SessionRecord } from "./index";

export type ActionStatus = "todo" | "doing" | "review" | "done";

/** The columns of the board, in their order. */
export const ACTION_STATUSES: readonly ActionStatus[] = ["todo", "doing", "review", "done"];

/** The stages of work an order or an action can be of. */
export type WorkStage = "plan" | "implementation" | "tests" | "review" | "docs";
export const WORK_STAGES: readonly WorkStage[] = ["plan", "implementation", "tests", "review", "docs"];

/** The tag of a stage, as it is written at the head of an order. */
export const STAGE_TAGS: Record<WorkStage, string> = { plan: "#plan", implementation: "#impl", tests: "#tests", review: "#revue", docs: "#docs" };

export interface ProjectAction {
  id: string;
  projectId: string;
  title: string;
  details: string;
  status: ActionStatus;
  /** The stage of its orders, when it has one. */
  stage: WorkStage | null;
  branch: string | null;
  /** The session that carries it. */
  sessionId: string | null;
  /** Its place in its column. */
  position: number;
  createdAt: string;
  updatedAt: string;
  doneAt: string | null;
}

/** How many actions a project holds in each column. */
export interface ActionCounts {
  todo: number;
  doing: number;
  review: number;
  done: number;
}

/** Actions done that the board lists, the latest first. */
export const ACTIONS_DONE_SHOWN = 30;

/** What the daemon answers of the actions of a project. */
export interface ProjectActionsView {
  /** The actions to do, in progress and in review, then the last ones done. */
  actions: ProjectAction[];
  /** Actions done beyond the ones listed. */
  doneMore: number;
  /** The sessions the actions carry, for their dot and their time. */
  sessions: Array<Pick<SessionRecord, "id" | "status" | "lastActivityAt">>;
}

export function countActions(actions: readonly Pick<ProjectAction, "status">[]): ActionCounts {
  const counts: ActionCounts = { todo: 0, doing: 0, review: 0, done: 0 };
  for (const action of actions) counts[action.status] += 1;
  return counts;
}

/** The place of a new card in a column: after the last one. */
export function nextPosition(actions: readonly Pick<ProjectAction, "status" | "position">[], status: ActionStatus): number {
  return actions.filter((action) => action.status === status).reduce((max, action) => Math.max(max, action.position), -1) + 1;
}

/** What an action needs to know of its session. A SessionRecord does. */
export interface SessionForAction {
  id: string;
  status: string;
  closedAt: string | null;
  archivedAt: string | null;
  /** When the status last changed. Null for a session discovered without it. */
  statusSince?: string | null;
  lastActivityAt?: string | null;
}

/**
 * What an action becomes from its session: null when it stays.
 *
 * En cours passes to En revue when its session ended a turn without error since the launch (a
 * session idle since before stays so, and an error leaves the action where it is). En revue
 * passes to Fait when its session is closed or archived.
 */
export function nextActionStatus(action: Pick<ProjectAction, "status" | "updatedAt">, session: SessionForAction): ActionStatus | null {
  const ended = session.closedAt !== null || session.archivedAt !== null || session.status === "archived";
  if (action.status === "doing") {
    if (ended) return "review";
    if (session.status !== "idle" && session.status !== "completed") return null;
    const since = session.statusSince ?? session.lastActivityAt ?? null;
    return since !== null && since >= action.updatedAt ? "review" : null;
  }
  if (action.status === "review") return ended ? "done" : null;
  return null;
}

/** The actions an alignment changes: each one aligned on its session, a link to a session that is gone cleared. */
export function alignActions<T extends ProjectAction>(actions: readonly T[], sessions: readonly SessionForAction[], now: string): T[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const changed: T[] = [];
  for (const action of actions) {
    if (!action.sessionId) continue;
    const session = byId.get(action.sessionId);
    if (!session) {
      changed.push({ ...action, sessionId: null });
      continue;
    }
    const next = nextActionStatus(action, session);
    if (next) changed.push({ ...action, status: next, updatedAt: now, doneAt: next === "done" ? now : action.doneAt });
  }
  return changed;
}

/** The order an action launches: its title with the tag of its stage, then its details. */
export function actionOrder(action: Pick<ProjectAction, "title" | "details" | "stage">): string {
  const title = `${action.stage ? `${STAGE_TAGS[action.stage]} ` : ""}${action.title.trim()}`;
  const details = action.details.trim();
  return details ? `${title}\n\n${details}` : title;
}

/**
 * The actions a move changes when one of them is placed in a column at a place (`null`: the end
 * of the column): the card moved, and the cards renumbered around it in both columns.
 */
export function placeAction<T extends ProjectAction>(actions: readonly T[], actionId: string, status: ActionStatus, position: number | null, now: string): T[] {
  const moved = actions.find((action) => action.id === actionId);
  if (!moved) return [];
  const others = actions.filter((action) => action.id !== actionId);
  const column = (name: ActionStatus): T[] => others.filter((action) => action.status === name).sort((a, b) => a.position - b.position);
  const placed = column(status);
  const at = position === null ? placed.length : Math.max(0, Math.min(position, placed.length));
  const doneAt = status === "done" ? moved.doneAt ?? now : null;
  placed.splice(at, 0, { ...moved, status, doneAt });
  const changed: T[] = [];
  placed.forEach((action, index) => {
    const before = actions.find((item) => item.id === action.id);
    if (!before || before.status !== status || before.position !== index || before.doneAt !== action.doneAt) {
      changed.push({ ...action, position: index, updatedAt: now });
    }
  });
  // The column left behind is renumbered on a move to another column alone: the first loop already
  // numbered the whole column when the card stayed in its own.
  if (moved.status !== status) {
    column(moved.status).forEach((action, index) => {
      if (action.position !== index) changed.push({ ...action, position: index, updatedAt: now });
    });
  }
  return changed;
}
