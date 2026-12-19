import React from "react";
import type { ProjectInspection } from "@thinnytt/shared";
import { useLang, useT } from "../../i18n";
import { AGENT_LABELS, formatRelativeTime } from "../../projectUtils";

const SummaryField: React.FC<{
  label: string;
  value: string;
  mono?: boolean;
  /** True: the field takes two tracks, for a value that reads whole. */
  wide?: boolean;
  /** What the field says when the pointer rests on it. Default: the value again. */
  title?: string;
}> = ({ label, value, mono = false, wide = false, title }) => (
  // The title says a value again when a narrow column cuts it.
  <div className={`inspect-field${wide ? " is-wide" : ""}`} title={title ?? value}>
    <span className="inspect-field-label">{label}</span>
    <span className={`inspect-field-value${mono ? " is-mono" : ""}`}>{value}</span>
  </div>
);

/**
 * The summary of a project: its branch, its agent, its sessions and its dates. Its path stays in
 * the head of the page, which already names it.
 */
export const ProjectSummary: React.FC<{ inspection: ProjectInspection }> = ({ inspection }) => {
  const t = useT();
  const lang = useLang();
  const locale = lang === "fr" ? "fr-FR" : "en-US";
  // The day and the minute: a second says nothing of a project.
  const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : "-");
  const { project } = inspection;
  return (
    <section className="journal-section" aria-labelledby="inspect-summary">
      <h2 id="inspect-summary" className="journal-head">{t("inspectSummaryHead")}</h2>
      <div className="inspect-grid">
        <SummaryField label={t("inspectFieldBranch")} value={project.gitBranch ?? "-"} mono wide />
        <SummaryField label={t("inspectFieldAgent")} value={AGENT_LABELS[project.defaultAgent]} />
        <SummaryField label={t("inspectFieldSessions")} value={String(inspection.sessionsTotal)} />
        {/* The day of creation, and the last update as the console says every date: so long ago.
            The title keeps the day and the minute. Both stay short enough for a narrow track. */}
        <SummaryField label={t("inspectFieldCreated")} value={project.createdAt ? new Date(project.createdAt).toLocaleDateString(locale, { dateStyle: "medium" }) : "-"} title={when(project.createdAt)} />
        <SummaryField label={t("inspectFieldUpdated")} value={formatRelativeTime(project.updatedAt, lang)} title={when(project.updatedAt)} />
      </div>
      {!inspection.folderExists ? <p className="journal-empty">{t("inspectFolderMissing")}</p> : null}
    </section>
  );
};
