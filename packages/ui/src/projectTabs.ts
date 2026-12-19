import type { TKey } from "./i18n";

/** The tabs of a project, in their order. `sessions` is shown in the Expert alone: its table of the sessions, named apart from the section Sessions of the tab Actions. */
export type ProjectTab = "journal" | "report" | "actions" | "team" | "context" | "sessions";
export const PROJECT_TABS: readonly ProjectTab[] = ["journal", "report", "actions", "team", "context", "sessions"];

export const TAB_KEYS = {
  journal: "projectJournalTab",
  report: "projectReportTab",
  actions: "projectActionsTab",
  team: "projectTeamTab",
  context: "projectContextTab",
  sessions: "projectSessionsTableTab",
} as const satisfies Record<ProjectTab, TKey>;

/** The tab to show: the one chosen while the project stayed, the journal again when it changed. */
export function tabForProject(last: { id: string; tab: ProjectTab }, projectId: string): ProjectTab {
  return last.id === projectId ? last.tab : "journal";
}
