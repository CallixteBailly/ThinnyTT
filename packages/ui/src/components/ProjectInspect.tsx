import React, { useEffect, useState } from "react";
import type { ProjectInspection, ProjectInspectionSession } from "@thinnytt/shared";
import { labelColon, useLang, useT } from "../i18n";
import { AGENT_LABELS, STATUS_DOT, formatRelativeTime, statusLabel } from "../projectUtils";

export interface ProjectInspectProps {
  inspection: ProjectInspection;
  /** True while the daemon writes the report again: the button then waits. */
  regenerating: boolean;
  /** Why the last write of the report failed. Null when it did not. */
  reportError: string | null;
  onRegenerate: () => void;
  onSelectSession: (sessionId: string) => void;
}

/** A field of the summary: what it is called, and what it is. */
const SummaryField: React.FC<{ label: string; value: string; title?: string }> = ({ label, value, title }) => (
  <div className="inspect-field">
    <span className="inspect-field-label">{label}</span>
    <span className="inspect-field-value" title={title ?? value}>
      {value}
    </span>
  </div>
);

/** One session of the project, as a line of the journal: dot, title, meta, time, open. */
const SessionRow: React.FC<{
  session: ProjectInspectionSession;
  nowMs: number;
  onSelectSession: (sessionId: string) => void;
}> = ({ session, nowMs, onSelectSession }) => {
  const t = useT();
  const lang = useLang();
  const meta = [AGENT_LABELS[session.agentType], statusLabel(lang, session.status)];
  if (session.costUsd && session.costUsd > 0) meta.push(`$${session.costUsd.toFixed(session.costUsd < 1 ? 4 : 2)}`);
  return (
    <li className="jrow">
      <div className="jrow-main">
        <div className="jrow-top">
          <i className={`dot ${STATUS_DOT[session.status]}`} aria-hidden="true" />
          <div className="jrow-title" title={session.title}>
            {session.title}
          </div>
        </div>
        <div className="jrow-meta">{meta.join(" · ")}</div>
      </div>
      <div className="jrow-tail">
        {session.updatedAt && (
          <span className="jrow-time" title={new Date(session.updatedAt).toLocaleString(lang)}>
            {formatRelativeTime(session.updatedAt, lang, nowMs)}
          </span>
        )}
        <button
          type="button"
          className="mini-btn"
          onClick={() => {
            onSelectSession(session.id);
          }}
        >
          {t("open")}
        </button>
      </div>
    </li>
  );
};

/**
 * The inspection of a project: its summary, its report of architecture, its sessions and what it
 * works with in the skill base. The lines follow the ones of the journal, so both read alike.
 */
export const ProjectInspect: React.FC<ProjectInspectProps> = ({
  inspection,
  regenerating,
  reportError,
  onRegenerate,
  onSelectSession,
}) => {
  const t = useT();
  const lang = useLang();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const { project, skills, report } = inspection;

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const colon = labelColon(lang);
  const when = (iso: string | null | undefined): string =>
    iso ? new Date(iso).toLocaleString(lang === "fr" ? "fr-FR" : "en-US") : "-";

  const scopeLine = skills.scopeOpen
    ? t("inspectScopeOpen", { n: skills.activeTotal })
    : t("inspectScopeClosed", { colon, sources: skills.sources.length, n: skills.activeTotal });

  return (
    <div className="journal">
      <section className="journal-section" aria-labelledby="inspect-summary">
        <h2 id="inspect-summary" className="journal-head">
          {t("inspectSummaryHead")}
        </h2>
        <div className="inspect-grid">
          <SummaryField label={t("inspectFieldPath")} value={project.path} />
          <SummaryField
            label={t("inspectFieldBranch")}
            value={project.gitBranch ?? "-"}
          />
          <SummaryField label={t("inspectFieldAgent")} value={AGENT_LABELS[project.defaultAgent]} />
          <SummaryField label={t("inspectFieldCreated")} value={when(project.createdAt)} />
          <SummaryField label={t("inspectFieldUpdated")} value={when(project.updatedAt)} />
          <SummaryField
            label={t("inspectFieldSessions")}
            value={String(inspection.sessionsTotal)}
          />
        </div>
        {!inspection.folderExists && <p className="journal-empty">{t("inspectFolderMissing")}</p>}
      </section>

      <section className="journal-section" aria-labelledby="inspect-report">
        <h2 id="inspect-report" className="journal-head">
          {t("inspectReportHead")}
        </h2>
        <p className="journal-empty">
          {report.present
            ? t("inspectReportPresent", { date: when(report.generatedAt) })
            : t("inspectReportMissing")}
          {report.file ? ` (${report.file})` : ""}
        </p>
        {reportError && <p className="journal-empty">{t("inspectReportFailed")}{reportError ? ` : ${reportError}` : ""}</p>}
        <div className="inspect-actions">
          <button type="button" className="btn btn-sm" disabled={regenerating} onClick={onRegenerate}>
            {regenerating ? t("inspectRegenerating") : t("inspectRegenerate")}
          </button>
        </div>
      </section>

      <section className="journal-section" aria-labelledby="inspect-sessions">
        <h2 id="inspect-sessions" className="journal-head">
          {t("inspectSessionsHead", { n: inspection.sessionsTotal })}
          <span className="journal-count">{inspection.sessions.length}</span>
        </h2>
        {inspection.sessions.length === 0 ? (
          <p className="journal-empty">{t("inspectNoSessions")}</p>
        ) : (
          <ul className="journal-list">
            {inspection.sessions.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                nowMs={nowMs}
                onSelectSession={onSelectSession}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="journal-section" aria-labelledby="inspect-skills">
        <h2 id="inspect-skills" className="journal-head">
          {t("inspectSkillsHead")}
        </h2>
        <p className="journal-empty">{scopeLine}</p>
        {skills.picked.length > 0 && (
          <p className="journal-empty">
            {t("inspectSkillsPicked")}{colon}
            {skills.picked.join(", ")}
          </p>
        )}
        <h3 className="journal-subhead">{t("inspectSourcesHead")}</h3>
        {skills.sources.length === 0 ? (
          <p className="journal-empty">{t("inspectSkillsNone")}</p>
        ) : (
          <ul className="journal-list">
            {skills.sources.map((source) => (
              <li key={source.id} className="jrow">
                <div className="jrow-main">
                  <div className="jrow-title" title={source.repository}>
                    {source.name}
                  </div>
                  <div className="jrow-meta">
                    {t("inspectSourceCount", { n: source.count })} · {source.license}
                    {source.version ? ` · ${source.version}` : ""}
                  </div>
                </div>
                <div className="jrow-tail">
                  <span className="jrow-time">{source.ready ? t("inspectSkillReady") : t("inspectSkillNotReady")}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
        <h3 className="journal-subhead">{t("inspectSkillsActive")}</h3>
        {skills.active.length === 0 ? (
          <p className="journal-empty">{t("inspectSkillsNone")}</p>
        ) : (
          <ul className="journal-list">
            {skills.active.map((skill) => (
              <li key={skill.name} className="jrow">
                <div className="jrow-main">
                  <div className="jrow-title">{skill.name}</div>
                  <div className="jrow-detail" title={skill.description}>
                    {skill.description}
                  </div>
                </div>
                <div className="jrow-tail">
                  <span className="jrow-time">{skill.source}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
        <h3 className="journal-subhead">{t("inspectSkillsLocal")}</h3>
        {skills.local.length === 0 ? (
          <p className="journal-empty">{t("inspectSkillsNone")}</p>
        ) : (
          <ul className="journal-list">
            {skills.local.map((skill) => (
              <li key={skill.path} className="jrow">
                <div className="jrow-main">
                  <div className="jrow-title">{skill.name}</div>
                  {skill.description && (
                    <div className="jrow-detail" title={skill.description}>
                      {skill.description}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
