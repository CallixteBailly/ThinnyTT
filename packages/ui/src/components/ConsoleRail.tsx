import React from "react";
import { DEFAULT_ASSISTANT_NAME } from "@thinnytt/shared";
import {
  NO_PROJECT_KEY,
  projectGroupDisplayName,
  type ProjectGroup,
} from "../projectUtils";
import { useT, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { IconClock, IconPlus, IconSettings } from "./Icons";
import { IconChart, IconMemory } from "./NodIcons";

export interface ConsoleRailProps {
  projectGroups: ProjectGroup[];
  selectedProjectKey: string | null;
  lang: UiLang;
  /** What the interface calls the assistant (the rail entry carries its first letters). */
  assistantName?: string;
  onSelectProject: (groupKey: string) => void;
  /** Opens the settings in the centre. */
  onSelectSettings?: () => void;
  /** True while the settings are the active centre view. */
  settingsActive?: boolean;
  onOpenNewSession: () => void;
  /** Opens the conversation thread of the assistant (the console is the default view). */
  onSelectAssistant?: () => void;
  /** True while the thread of the assistant is the active centre view. */
  assistantActive?: boolean;
  /** Opens the list of scheduled tasks. */
  onSelectSchedules?: () => void;
  /** True while the scheduled tasks are the active centre view. */
  schedulesActive?: boolean;
  /** Opens the Usage & Budget view. */
  onSelectUsage?: () => void;
  usageActive?: boolean;
  /** Opens the Memory, Rules & Learned Skills view. */
  onSelectMemory?: () => void;
  memoryActive?: boolean;
  /** Comes back to the dashboard of the sessions, the default view of the centre. */
  onShowDashboard?: () => void;
  /** True while the dashboard is the view of the centre. */
  dashboardActive?: boolean;
}

function projectInitials(group: ProjectGroup): string {
  if (group.key === NO_PROJECT_KEY) return "np";
  const trimmed = group.name.trim();
  if (!trimmed) return "np";
  return trimmed.slice(0, 2).toLowerCase();
}

export const ConsoleRail: React.FC<ConsoleRailProps> = ({
  projectGroups,
  selectedProjectKey,
  lang,
  assistantName = DEFAULT_ASSISTANT_NAME,
  onSelectProject,
  onSelectSettings,
  settingsActive = false,
  onOpenNewSession,
  onSelectAssistant,
  assistantActive = false,
  onSelectSchedules,
  schedulesActive = false,
  onSelectUsage,
  usageActive = false,
  onSelectMemory,
  memoryActive = false,
  onShowDashboard,
  dashboardActive = false,
}) => {
  const t = useT();
  // "Th" for Thinny, "Al" for Alfred: the first two letters of the name as it is written.
  const initials = assistantName.trim().slice(0, 2);

  return (
    <nav className="rail" aria-label={t("projects")}>
      {/* The logo is the way back to the dashboard: a view of the rail replaces the centre, and
          nothing else brought the dashboard back once one had been opened */}
      <button
        type="button"
        className="rail-logo"
        onClick={onShowDashboard}
        title={t("dashboard")}
        aria-label={t("dashboard")}
        aria-pressed={dashboardActive}
      >
        TT
      </button>

      {onSelectAssistant && (
        <button
          type="button"
          className={`rail-btn ${assistantActive ? "is-on" : ""}`}
          onClick={onSelectAssistant}
          title={t("assistantCommandCenter", { name: assistantName })}
          aria-label={t("assistantCommandCenter", { name: assistantName })}
          aria-pressed={assistantActive}
        >
          {initials}
        </button>
      )}

      {onSelectSchedules && (
        <button
          type="button"
          className={`rail-btn ${schedulesActive ? "is-on" : ""}`}
          onClick={onSelectSchedules}
          title={t("schedules")}
          aria-label={t("schedules")}
          aria-pressed={schedulesActive}
        >
          <IconClock size={16} />
        </button>
      )}

      {onSelectUsage && (
        <button
          type="button"
          className={`rail-btn ${usageActive ? "is-on" : ""}`}
          onClick={onSelectUsage}
          title={ntr(lang, "navUsage")}
          aria-label={ntr(lang, "navUsage")}
          aria-pressed={usageActive}
        >
          <IconChart size={16} />
        </button>
      )}

      {onSelectMemory && (
        <button
          type="button"
          className={`rail-btn ${memoryActive ? "is-on" : ""}`}
          onClick={onSelectMemory}
          title={ntr(lang, "navMemory")}
          aria-label={ntr(lang, "navMemory")}
          aria-pressed={memoryActive}
        >
          <IconMemory size={16} />
        </button>
      )}

      {projectGroups.map((group) => {
        const displayName = projectGroupDisplayName(group, lang);
        const isSelected = selectedProjectKey === group.key;
        const isLive =
          group.runningCount > 0 ||
          group.openSessions.some((s) => s.status === "running");
        const classes = [
          "rail-btn",
          isSelected ? "is-on" : "",
          isLive ? "is-live" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={group.key}
            type="button"
            className={classes}
            title={displayName}
            aria-label={displayName}
            aria-pressed={isSelected}
            onClick={() => onSelectProject(group.key)}
          >
            {projectInitials(group)}
          </button>
        );
      })}

      <div className="rail-spacer" />

      {/* The settings are a view of the centre, like the schedules and the usage: the entry
          lights while the view is open */}
      {onSelectSettings && (
        <button
          type="button"
          className={`rail-btn${settingsActive ? " is-on" : ""}`}
          title={t("settings")}
          aria-label={t("settings")}
          aria-pressed={settingsActive}
          onClick={onSelectSettings}
        >
          <IconSettings size={16} />
        </button>
      )}

      <button
        type="button"
        className="rail-btn"
        title={t("newSession")}
        aria-label={t("newSession")}
        onClick={onOpenNewSession}
      >
        <IconPlus size={16} />
      </button>
    </nav>
  );
};
