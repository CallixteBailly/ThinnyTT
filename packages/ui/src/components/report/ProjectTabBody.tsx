import React from "react";
import type { AgentAvailability, AgentModelMap, ProjectJournal, ProjectRecord } from "@thinnytt/shared";
import { useT } from "../../i18n";
import type { ProjectTab } from "../../projectTabs";
import type { SettingsTab } from "../SettingsPanel";
import { ProjectJournal as JournalLists } from "../ProjectJournal";
import { ActionsTab } from "./ActionsTab";
import { ContextTab } from "./ContextTab";
import { ReportTab } from "./ReportTab";
import { TeamTab } from "./TeamTab";

/** The tabs of a project that still wait for their body: none, every tab is filled. */
export const PENDING_TABS = [] as const;

export interface ProjectTabBodyProps {
  tab: ProjectTab;
  project: ProjectRecord;
  /** Moves each time something of the project may have changed. */
  refreshKey: number;
  /** The journal of the project, read by the shell that shows it. */
  journal: ProjectJournal | null;
  journalError: string | null;
  onSelectSession: (sessionId: string) => void;
  /** Shows the table of the sessions (the Expert alone). */
  onShowAllSessions?: () => void;
  /** Sets the tab shown, so a line of the journal can open another one. */
  onOpenTab?: (tab: ProjectTab) => void;
  /** Replaces the project in the list of the shell, after a change of its scope. */
  onProject?: (project: ProjectRecord) => void;
  /** The tools of the Mac, drawn by the agents of the team. */
  agents?: readonly AgentAvailability[];
  /** The model of each agent, set in the settings. */
  agentModels?: AgentModelMap;
  /** Opens the settings of the shell on a tab. */
  onOpenSettings?: (tab: SettingsTab) => void;
}

/** What the tab shown holds. The journal comes from the shell; every other tab reads its own data, and only while it is shown. */
export const ProjectTabBody: React.FC<ProjectTabBodyProps> = (props) => {
  if (props.tab === "report") return <ReportTab key={props.project.id} project={props.project} refreshKey={props.refreshKey} />;
  if (props.tab === "actions") return <ActionsTab key={props.project.id} project={props.project} refreshKey={props.refreshKey} onSelectSession={props.onSelectSession} />;
  if (props.tab === "team")
    return (
      <TeamTab
        key={props.project.id}
        project={props.project}
        refreshKey={props.refreshKey}
        onProject={props.onProject ?? (() => undefined)}
        agents={props.agents ?? []}
        agentModels={props.agentModels ?? { claude: "", zcode: "", hermes: "", acp: "" }}
        onOpenSettings={props.onOpenSettings ?? (() => undefined)}
      />
    );
  if (props.tab === "context")
    return (
      <ContextTab
        key={props.project.id}
        project={props.project}
        refreshKey={props.refreshKey}
        onProject={props.onProject ?? (() => undefined)}
      />
    );
  if (props.tab === "journal") return <JournalTab {...props} />;
  // The table of the sessions is drawn by the Expert around the body: the body holds nothing for it.
  if (props.tab === "sessions") return null;
  return null;
};

const JournalTab: React.FC<ProjectTabBodyProps> = ({ journal, journalError, onSelectSession, onShowAllSessions, onOpenTab }) => {
  const t = useT();
  if (journal)
    return (
      <JournalLists
        journal={journal}
        onSelectSession={onSelectSession}
        onShowAllSessions={onShowAllSessions}
        onOpenActions={onOpenTab ? () => onOpenTab("actions") : undefined}
      />
    );
  if (journalError) {
    return (
      <div className="strips-empty">
        <strong>{t("journalUnavailable")}</strong>
        <span>{journalError}</span>
      </div>
    );
  }
  return null;
};
