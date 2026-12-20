import React, { useCallback, useState } from "react";
import type { ProjectRecord } from "@thinnytt/shared";
import { api } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { useProjectRead } from "../../useProjectRead";
import { BranchesView } from "./BranchesView";
import { ChangelogView } from "./ChangelogView";
import { ProjectSummary } from "./ProjectSummary";
import { SchemaView } from "./SchemaView";
import { SectionTabs } from "./SectionTabs";

type ReportSection = "schema" | "changelog" | "branches";
const SECTION_KEYS = { schema: "reportSubSchema", changelog: "reportSubChangelog", branches: "reportSubBranches" } as const;
const SECTIONS: readonly ReportSection[] = ["schema", "changelog", "branches"];

/** The tab Rapport: the summary of the project, the state of its report, then one of its three sections. */
export const ReportTab: React.FC<{ project: ProjectRecord; refreshKey: number }> = ({ project, refreshKey }) => {
  const t = useT();
  const lang = useLang();
  const locale = lang === "fr" ? "fr-FR" : "en-US";
  const [section, setSection] = useState<ReportSection>("schema");
  // True when the button of the section Branches asked for the changelog of what is left to ship.
  const [toShipFirst, setToShipFirst] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const readReport = useCallback((id: string) => api.getProjectReport(id).then((res) => res.report), []);
  // The report is built from the folder: it changes with its files, not with the sessions. The key
  // moves at best every three seconds while a session writes; the report follows it once a minute
  // at the most, and at once on ask (the button, a regeneration).
  const report = useProjectRead(project.id, refreshKey, readReport, { minIntervalMs: 60_000 });
  const readInspection = useCallback((id: string) => api.getProjectInspection(id).then((res) => res.inspection), []);
  const inspection = useProjectRead(project.id, refreshKey, readInspection);

  const regenerate = () => {
    if (regenerating) return;
    setRegenerating(true);
    setWriteError(null);
    api.regenerateProjectReport(project.id).then(
      (res) => {
        setRegenerating(false);
        if (res.report.error) setWriteError(res.report.error);
        else report.again();
      },
      (err) => {
        setRegenerating(false);
        setWriteError(err instanceof Error ? err.message : String(err));
      },
    );
  };

  const status = report.data?.status;
  // The mark of the state of the report, as the console marks a session: yellow while it is older
  // than its folder, green when it is current, red when it could not be read, grey when nothing is written.
  const mark = !report.data ? (report.error ? "dot-error" : null) : !status?.present ? "dot-idle" : report.data.stale ? "dot-running" : "dot-completed";
  const written = status?.generatedAt ? new Date(status.generatedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : "";
  const state = report.data
    ? status?.present
      ? `${t("inspectReportPresent", { date: written })} · ${report.data.stale ? t("reportStale") : t("reportUpToDate")}`
      : t("inspectReportMissing")
    : report.error
      ? t("reportUnavailable")
      : null;
  // The file of the report, named from the folder of the project when it lies inside it.
  const file = status?.file ? (status.file.startsWith(`${project.path}/`) ? status.file.slice(project.path.length + 1) : status.file) : null;

  return (
    <div className="report-tab">
      {inspection.data ? <ProjectSummary inspection={inspection.data} /> : null}
      <div className="report-bar">
        {mark ? <span className={`dot ${mark}`} aria-hidden="true" /> : null}
        {state ? (
          // The label and the state make one sentence: a space between them, not the gap of the bar.
          <span className="report-line">
            <span className="report-label">{t("projectReportTab")}{labelColon(lang)}</span>{" "}
            <span className="report-when">{state}</span>
          </span>
        ) : (
          // Before the first answer the row would hold its two buttons alone: it says what it waits for,
          // once, here, and the section under the tabs repeats nothing.
          <span className="report-label">{t("reportReading")}</span>
        )}
        <div className="report-bar-actions">
          <button type="button" className="btn btn-sm" disabled={regenerating} onClick={regenerate}>
            {regenerating ? t("inspectRegenerating") : t("inspectRegenerate")}
          </button>
          <button type="button" className="btn btn-sm" onClick={report.again}>
            {t("reportRefresh")}
          </button>
        </div>
      </div>
      {writeError ? <p className="journal-empty t-error">{t("inspectReportFailed")}{labelColon(lang)}{writeError}</p> : null}
      {file ? <p className="report-path" title={status?.file ?? file}>{file}</p> : null}
      <SectionTabs
        label={t("inspectReportHead")}
        sections={SECTIONS.map((id) => ({ id, label: t(SECTION_KEYS[id]) }))}
        value={section}
        // A click on a section itself clears what the section Branches may have asked for.
        onChange={(id) => {
          setSection(id);
          setToShipFirst(false);
        }}
      />
      {section === "schema" ? (
        report.data?.build ? (
          <SchemaView build={report.data.build} />
        ) : report.error ? (
          <div className="strips-empty">
            <strong>{t("reportUnavailable")}</strong>
            <span>{report.error}</span>
          </div>
        ) : report.data ? (
          // The summary above already says it when the folder is gone: the section repeats nothing.
          inspection.data && !inspection.data.folderExists ? null : <p className="journal-empty">{t("inspectFolderMissing")}</p>
        ) : null
      ) : section === "changelog" ? (
        <ChangelogSection project={project} refreshKey={refreshKey} onChooseProduction={() => setSection("branches")} toShipFirst={toShipFirst} />
      ) : (
        <BranchesSection
          project={project}
          refreshKey={refreshKey}
          onShowToShip={() => {
            setSection("changelog");
            setToShipFirst(true);
          }}
        />
      )}
    </div>
  );
};

const ChangelogSection: React.FC<{ project: ProjectRecord; refreshKey: number; onChooseProduction: () => void; toShipFirst: boolean }> = ({
  project,
  refreshKey,
  onChooseProduction,
  toShipFirst,
}) => {
  const read = useCallback((id: string) => api.getProjectChangelog(id).then((res) => res.changelog), []);
  const { data, error } = useProjectRead(project.id, refreshKey, read, { minIntervalMs: 15_000 });
  return <ChangelogView changelog={data} error={error} onChooseProduction={onChooseProduction} toShipFirst={toShipFirst} />;
};

const BranchesSection: React.FC<{ project: ProjectRecord; refreshKey: number; onShowToShip: () => void }> = ({ project, refreshKey, onShowToShip }) => {
  const read = useCallback((id: string) => api.getProjectBranches(id).then((res) => res.branches), []);
  // Nine git commands a read at the least, twelve or so when a reference of production resolves,
  // and one merge-base more for each branch production holds: the branches follow the key five
  // seconds apart at the least, and at once after a write. The floor of five seconds bounds the cost.
  const { data, error, again } = useProjectRead(project.id, refreshKey, read, { minIntervalMs: 5_000 });
  return <BranchesView project={project} branches={data} error={error} onRefresh={again} onShowToShip={onShowToShip} />;
};
