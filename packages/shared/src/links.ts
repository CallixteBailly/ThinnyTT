/**
 * The links that open the app on what they name, whether it is launched or not: macOS starts it
 * and hands it the link. The shell of the Mac reads the host and the first section of the path
 * (`AppDelegate.m`), then loads the console with the matching query (see `CONSOLE_QUERY`).
 */
export const APP_URL_SCHEME = "thinnytt";

/** The hosts of the links of the app: a project, the page of a scheduled task. */
export type AppLinkTarget = "project" | "report";

/** The keys of the query of the address of the console. The shell writes them, the page reads them. */
export const CONSOLE_QUERY = {
  session: "session",
  project: "project",
  report: "report",
} as const;

/** The link that opens a project of the app on its page. */
export function projectDeepLink(projectId: string): string {
  return `${APP_URL_SCHEME}://project/${encodeURIComponent(projectId)}`;
}

/** The link that opens the page of a scheduled task on the report tab of its session. */
export function reportDeepLink(scheduleId: string): string {
  return `${APP_URL_SCHEME}://report/${encodeURIComponent(scheduleId)}`;
}

/** What a link of the app names, or null when it is not one: another scheme, or another host. */
export function readAppLink(link: string): { target: AppLinkTarget; id: string } | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_URL_SCHEME}:`) return null;
  const target = url.hostname.toLowerCase();
  if (target !== "project" && target !== "report") return null;
  let id = "";
  try {
    id = decodeURIComponent(url.pathname.replace(/^\/+/, "").split("/")[0] ?? "");
  } catch {
    return null;
  }
  return id.trim().length > 0 ? { target, id } : null;
}
