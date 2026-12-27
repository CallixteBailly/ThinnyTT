import {
  localServerUrl,
  type ProjectAddressLabelId,
  type ProjectFoundAddress,
  type ProjectLink,
  type ProjectLocalServer,
  type ProjectRecord,
  sameAddress,
  type ScheduleRecord,
} from "@thinnytt/shared";
import type { UiLang } from "./i18n";
import { ntr, type NodKey } from "./nodStrings";

/** Reports named on the card of a project, at the most: the others are read in the view of the tasks. */
export const CARD_REPORTS_MAX = 3;
/** Addresses found in the folder named on the card of a project, at the most: the others are read on the page of the project. */
export const CARD_FOUND_MAX = 3;

const KIND_KEY: Partial<Record<ProjectAddressLabelId, NodKey>> = {
  production: "projectsAddressKindProduction",
  staging: "projectsAddressKindStaging",
  preview: "projectsAddressKindPreview",
  site: "projectsAddressKindSite",
  vercel: "projectsAddressKindVercel",
  pages: "projectsAddressKindPages",
  firebase: "projectsAddressKindFirebase",
  fly: "projectsAddressKindFly",
  heroku: "projectsAddressKindHeroku",
};

/** The word a kind of address found in a folder is read by. */
export function foundAddressLabel(lang: UiLang, label: ProjectAddressLabelId): string {
  return ntr(lang, KIND_KEY[label] ?? "projectsAddressKindSite");
}

/** The host an address opens, with its port when it has one. The address itself when it does not read as one. */
export function addressHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/**
 * The addresses found in the folder of a project that stand beside the ones it keeps: one found
 * where an address is already kept is not said twice, and three are named at the most.
 */
export function foundNotKept(project: Pick<ProjectRecord, "links">, found: readonly ProjectFoundAddress[]): ProjectFoundAddress[] {
  const links = project.links ?? [];
  return found.filter((address) => !links.some((link) => sameAddress(link.url, address.url))).slice(0, CARD_FOUND_MAX);
}

/** What the card of a project opens: each address kept on it or found in its folder, each server that listens from it, the report of each of its tasks that ran. */
export interface ProjectDestinations {
  servers: readonly ProjectLocalServer[];
  links: readonly ProjectLink[];
  found: readonly ProjectFoundAddress[];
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

/** What the card of a project opens, given what listens from its folder, what its folder declares and the tasks of the shell. */
export function projectDestinations(
  project: Pick<ProjectRecord, "id" | "links">,
  servers: readonly ProjectLocalServer[],
  schedules: readonly ScheduleRecord[],
  found: readonly ProjectFoundAddress[] = [],
): ProjectDestinations {
  return { servers, links: project.links ?? [], found: foundNotKept(project, found), reports: projectReports(project.id, schedules) };
}

/** The address a browser opens for a local server, without its scheme: "localhost:3000". */
export function localServerHost(server: Pick<ProjectLocalServer, "address" | "port">): string {
  return localServerUrl(server.address, server.port).slice("http://".length);
}
