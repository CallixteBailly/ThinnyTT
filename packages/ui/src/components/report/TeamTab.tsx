import React, { useState } from "react";
import type { AgentAvailability, AgentModelMap, ProjectRecord } from "@thinnytt/shared";
import { useT } from "../../i18n";
import type { SettingsTab } from "../SettingsPanel";
import { AgentsSection } from "./AgentsSection";
import { SectionTabs } from "./SectionTabs";
import { SkillsSection } from "./SkillsSection";

export interface TeamTabProps {
  project: ProjectRecord;
  refreshKey: number;
  /** The project as the daemon answered it after a change of its scope. */
  onProject: (project: ProjectRecord) => void;
  agents: readonly AgentAvailability[];
  agentModels: AgentModelMap;
  onOpenSettings: (tab: SettingsTab) => void;
}

type TeamSection = "skills" | "agents";

/** The tab Compétences et agents: what the project used and calls on, then its agents, one at a
   time under two tabs, as the tab Rapport holds its three sections. */
export const TeamTab: React.FC<TeamTabProps> = (props) => {
  const t = useT();
  const [section, setSection] = useState<TeamSection>("skills");
  return (
    <div className="report-sections">
      <SectionTabs
        label={t("teamSectionsLabel")}
        sections={[
          { id: "skills", label: t("teamSubSkills") },
          { id: "agents", label: t("teamSubAgents") },
        ]}
        value={section}
        onChange={setSection}
      />
      {section === "skills" ? (
        <SkillsSection project={props.project} refreshKey={props.refreshKey} onProject={props.onProject} />
      ) : (
        <AgentsSection project={props.project} refreshKey={props.refreshKey} agents={props.agents} agentModels={props.agentModels} onOpenSettings={props.onOpenSettings} />
      )}
    </div>
  );
};
