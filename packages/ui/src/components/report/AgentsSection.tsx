import React, { useCallback, useId, useState } from "react";
import type { AgentAvailability, AgentModelMap, SpecialistAgent, SpecialistsOverview } from "@thinnytt/shared";
import { api } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { AGENT_LABELS, formatRelativeTime } from "../../projectUtils";
import { useProjectRead } from "../../useProjectRead";
import type { SettingsTab } from "../SettingsPanel";
import { SpecialistForm, type SpecialistInput } from "./SpecialistForm";

/** The specialists of a project: those its sessions invited first, by how much they worked, then the others. */
export function orderSpecialists(
  specialists: readonly SpecialistAgent[],
  use: ReadonlyArray<{ specialistId: string; sessions: number; lastAt: string | null }> = [],
): Array<{ specialist: SpecialistAgent; sessions: number; lastAt: string | null }> {
  const of = new Map(use.map((item) => [item.specialistId, item]));
  return specialists
    .map((specialist) => ({
      specialist,
      sessions: of.get(specialist.id)?.sessions ?? 0,
      lastAt: of.get(specialist.id)?.lastAt ?? null,
    }))
    .sort(
      (a, b) =>
        b.sessions - a.sessions ||
        (b.lastAt ?? "").localeCompare(a.lastAt ?? "") ||
        a.specialist.name.localeCompare(b.specialist.name),
    );
}

export interface AgentsViewProps {
  overview: SpecialistsOverview | null;
  error: string | null;
  agents: readonly AgentAvailability[];
  agentModels: AgentModelMap;
  onEdit: (specialist: SpecialistAgent) => void;
  onNew: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
}

/** The agents drawn: the tools of the Mac, then the specialists of the project. */
export const AgentsView: React.FC<AgentsViewProps> = ({ overview, error, agents, agentModels, onEdit, onNew, onOpenSettings }) => {
  const t = useT();
  const lang = useLang();
  const codeId = useId();
  const projId = useId();
  const nowMs = Date.now();
  const ordered = orderSpecialists(overview?.specialists ?? [], overview?.use);
  return (
    <>
      <section className="journal-section" aria-labelledby={codeId}>
        <h2 id={codeId} className="journal-head">
          {t("codeAgentsHead")}
          {/* One way to the settings for every tool: the model of each is chosen on the same page. */}
          <button type="button" className="mini-btn" onClick={() => onOpenSettings("agents")}>
            {t("codeAgentChange")}
          </button>
        </h2>
        <ul className="skse-list">
          {agents.map((agent) => (
            <li key={agent.agentType} className="skse-row">
              <span className="brs-name">{AGENT_LABELS[agent.agentType]}</span>
              <span className="skse-state">{agent.installed ? t("codeAgentInstalled") : t("codeAgentMissing")}</span>
              <span className="skse-desc">{`${t("codeAgentModel")}${labelColon(lang)}${agentModels[agent.agentType]?.trim() || t("codeAgentModelNone")}`}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="journal-section" aria-labelledby={projId}>
        <h2 id={projId} className="journal-head">
          {t("projectAgentsHead")}
          <span className="journal-count">{ordered.length}</span>
          <button type="button" className="btn btn-sm btn-go" onClick={onNew}>
            {t("specialistNew")}
          </button>
        </h2>
        {error ? <p className="journal-empty t-error">{t("agentsUnavailable")}</p> : null}
        {ordered.length === 0 && !error ? <p className="journal-empty">{t("projectAgentsNone")}</p> : null}
        <ul className="skse-list">
          {ordered.map(({ specialist, sessions, lastAt }) => (
            <li key={specialist.id} className="skse-row">
              <div className="skse-main">
                <span className="brs-name">{specialist.name}</span>
                <span className="skse-desc">
                  {specialist.domain} · {specialist.mission || specialist.triggers.join(", ")}
                </span>
                <span className="skse-state">
                  {sessions === 1 ? t("projectAgentsSessionsOne") : t("projectAgentsSessions", { n: sessions })}
                  {lastAt ? ` · ${formatRelativeTime(lastAt, lang, nowMs)}` : ""}
                  {specialist.state === "retired" ? ` · ${t("projectAgentRetired")}` : ""}
                </span>
              </div>
              <button type="button" className="mini-btn" onClick={() => onEdit(specialist)}>
                {t("actionEdit")}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
};

export interface AgentsSectionProps {
  project: { id: string };
  refreshKey: number;
  agents: readonly AgentAvailability[];
  agentModels: AgentModelMap;
  onOpenSettings: (tab: SettingsTab) => void;
}

/** The agents of the tab Compétences et agents: read, drawn, and managed. */
export const AgentsSection: React.FC<AgentsSectionProps> = ({ project, refreshKey, agents, agentModels, onOpenSettings }) => {
  const t = useT();
  const editId = useId();
  const [editing, setEditing] = useState<SpecialistAgent | "new" | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const read = useCallback((id: string) => api.getSpecialists(id), []);
  const { data, error, again } = useProjectRead(project.id, refreshKey, read, { minIntervalMs: 15_000 });

  const save = (input: SpecialistInput, id?: string) => {
    setFailure(null);
    setSaving(true);
    (id ? api.updateSpecialist(id, input) : api.createSpecialist(input)).then(
      () => {
        setSaving(false);
        setEditing(null);
        again();
      },
      (err) => {
        setSaving(false);
        setFailure(err instanceof Error ? err.message : t("skillsSaveFailed"));
      },
    );
  };

  return (
    <div className="skse">
      <AgentsView
        overview={data ?? null}
        error={error}
        agents={agents}
        agentModels={agentModels}
        onEdit={setEditing}
        onNew={() => setEditing("new")}
        onOpenSettings={onOpenSettings}
      />
      {editing ? (
        <section className="journal-section" aria-labelledby={editId}>
          <h2 id={editId} className="journal-head">{editing === "new" ? t("specialistNew") : t("actionEdit")}</h2>
          {failure ? <p className="journal-empty t-error">{failure}</p> : null}
          <SpecialistForm
            key={editing === "new" ? "new" : editing.id}
            specialist={editing === "new" ? undefined : editing}
            saving={saving}
            onSave={(input) => save(input, editing === "new" ? undefined : editing.id)}
            onCancel={() => setEditing(null)}
          />
        </section>
      ) : null}
    </div>
  );
};
