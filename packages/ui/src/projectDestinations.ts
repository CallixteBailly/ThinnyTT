import {
  localServerUrl,
  type ProjectLink,
  type ProjectLocalServer,
  type ProjectRecord,
  type ScheduleRecord,
} from "@thinnytt/shared";

/** Reports named on the card of a project, at the most: the others are read in the view of the tasks. */
export const CARD_REPORTS_MAX = 3;

/** What the card of a project opens: each server that listens from its folder, each address kept on it, the report of each of its tasks that ran. */
export interface ProjectDestinations {
  servers: readonly ProjectLocalServer[];
  links: readonly ProjectLink[];
  reports: readonly ScheduleRecord[];
}

/** The moment of the last run of a task, or else the last change of its record. Zero when neither reads. */
function reportMoment(schedule: ScheduleRecord): number {
  for (const text of [schedule.lastRunAt, schedule.updatedAt]) {
    const moment = Date.parse(text ?? "");
    if (!Number.isNaN(moment)) return moment;
  }
  return 0;
}

/**
 * The tasks of a project whose report a click can open: those that reached a session, the last one
 * that ran first, three at the most. A task that never ran has no report to open.
 */
export function projectReports(projectId: string, schedules: readonly ScheduleRecord[]): ScheduleRecord[] {
  return schedules
    .filter((schedule) => schedule.projectId === projectId && Boolean(schedule.lastSessionId ?? schedule.sessionId ?? null))
    .sort((a, b) => reportMoment(b) - reportMoment(a))
    .slice(0, CARD_REPORTS_MAX);
}

/** What the card of a project opens, given what listens from its folder and the tasks of the shell. */
export function projectDestinations(
  project: Pick<ProjectRecord, "id" | "links">,
  servers: readonly ProjectLocalServer[],
  schedules: readonly ScheduleRecord[],
): ProjectDestinations {
  return { servers, links: project.links ?? [], reports: projectReports(project.id, schedules) };
}

/** The address a browser opens for a local server, without its scheme: "localhost:3000". */
export function localServerHost(server: Pick<ProjectLocalServer, "address" | "port">): string {
  return localServerUrl(server.address, server.port).slice("http://".length);
}
