import React from "react";
import { useT } from "../../i18n";
import { PROJECT_TABS, TAB_KEYS, type ProjectTab } from "../../projectTabs";

export interface ProjectTabBarProps {
  tab: ProjectTab;
  onChange: (tab: ProjectTab) => void;
  /** False in the Simple, which has no table of sessions. */
  showSessions?: boolean;
}

/** The tabs of a project, as a segmented row. */
export const ProjectTabBar: React.FC<ProjectTabBarProps> = ({ tab, onChange, showSessions = true }) => {
  const t = useT();
  return (
    <div className="seg" role="group" aria-label={t("projectViewSwitch")}>
      {PROJECT_TABS.filter((id) => id !== "sessions" || showSessions).map((id) => (
        <button key={id} type="button" className={`seg-btn${tab === id ? " is-on" : ""}`} aria-pressed={tab === id} onClick={() => onChange(id)}>
          {t(TAB_KEYS[id])}
        </button>
      ))}
    </div>
  );
};
