import React, { useState } from "react";
import type { ProjectChangelog } from "@thinnytt/shared";
import { labelColon, useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { groupCommitsByDay, visibleCommits, type CommitFilter } from "../../reportRules";

const FILTERS: readonly CommitFilter[] = ["all", "feat", "fix", "docs", "refactor", "test", "other"];
const FILTER_KEYS = {
  all: "reportKindAll",
  feat: "commitTypeFeat",
  fix: "commitTypeFix",
  docs: "commitTypeDocs",
  refactor: "commitTypeRefactor",
  test: "commitTypeTest",
  other: "changelogFilterOther",
} as const;
const TYPE_KEYS = {
  feat: "commitTypeFeat",
  fix: "commitTypeFix",
  docs: "commitTypeDocs",
  refactor: "commitTypeRefactor",
  test: "commitTypeTest",
  chore: "commitTypeChore",
  perf: "commitTypePerf",
  build: "commitTypeBuild",
  ci: "commitTypeCi",
  style: "commitTypeStyle",
  revert: "commitTypeRevert",
} as const;

export interface ChangelogViewProps {
  changelog: ProjectChangelog | null;
  error: string | null;
  /** Opens the section where the reference of production is chosen. Optional. */
  onChooseProduction?: () => void;
  /** First value of the filter on what is left to ship, asked by the button of the section Branches. */
  toShipFirst?: boolean;
}

/** The changelog of a project: the commits of its branch, typed and grouped by day. */
export const ChangelogView: React.FC<ChangelogViewProps> = ({ changelog, error, onChooseProduction, toShipFirst }) => {
  const t = useT();
  const lang = useLang();
  const [filter, setFilter] = useState<CommitFilter>("all");
  const [showMerges, setShowMerges] = useState(false);
  // True after a click on what is left to ship: the list then holds those commits alone. The
  // section is mounted again each time it is shown, so the first value asked by the tab is read then.
  const [toShipOnly, setToShipOnly] = useState(toShipFirst === true);
  const [open, setOpen] = useState<string | null>(null);
  const nowMs = Date.now();
  const locale = lang === "fr" ? "fr-FR" : "en-US";

  if (error) {
    return (
      <div className="strips-empty">
        <strong>{t("changelogUnavailable")}</strong>
        <span>{error}</span>
      </div>
    );
  }
  // Until the first read answers, the section says that it reads instead of staying blank.
  if (!changelog) return <p className="journal-empty">{t("reportReading")}</p>;
  // The repository is there, but a read of git failed: the words of git, never the line of a folder without git.
  if (changelog.readError) {
    return (
      <div className="strips-empty">
        <strong>{t("changelogUnavailable")}</strong>
        <span>{changelog.readError}</span>
      </div>
    );
  }
  if (!changelog.isRepo) return <p className="journal-empty">{t("changelogNoRepo")}</p>;

  const merges = changelog.commits.filter((commit) => commit.merge).length;
  const shown = visibleCommits(changelog.commits, filter, showMerges, toShipOnly);
  const days = groupCommitsByDay(shown, lang, nowMs);
  const more = Math.max(0, changelog.total - changelog.commits.length);

  return (
    <div className="clog">
      <div className="clog-band">
        <span>
          {t("changelogBranch")}
          {labelColon(lang)}
          <b>{changelog.branch ?? "HEAD"}</b>
        </span>
        <span>{t("changelogCommits", { n: changelog.total })}</span>
        {changelog.production ? (
          <>
            <span>
              {t("changelogProduction")}
              {labelColon(lang)}
              <b>{changelog.production.ref}</b>
            </span>
            {changelog.toShip ? (
              <button
                type="button"
                className={`mini-btn${toShipOnly ? " is-on" : ""}`}
                aria-pressed={toShipOnly}
                onClick={() => setToShipOnly((previous) => !previous)}
              >
                {t("changelogToShip", { n: changelog.toShip })}
              </button>
            ) : null}
            {changelog.behind ? <span>{changelog.behind === 1 ? t("changelogBehindOne") : t("changelogBehindMany", { n: changelog.behind })}</span> : null}
          </>
        ) : (
          <span>
            {t("changelogProductionNone")}
            {onChooseProduction ? (
              <>
                {" · "}
                <button type="button" className="mini-btn" onClick={onChooseProduction}>
                  {t("changelogChooseProduction")}
                </button>
              </>
            ) : null}
          </span>
        )}
        {changelog.unpushed ? <span>{changelog.unpushed === 1 ? t("changelogUnpushedOne") : t("changelogUnpushedMany", { n: changelog.unpushed })}</span> : null}
      </div>
      <div className="clog-filters" role="group" aria-label={t("changelogCommits", { n: changelog.total })}>
        {FILTERS.map((id) => (
          <button key={id} type="button" className={`seg-btn${filter === id ? " is-on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {t(FILTER_KEYS[id])}
          </button>
        ))}
        {merges > 0 ? (
          <button type="button" className={`seg-btn${showMerges ? " is-on" : ""}`} aria-pressed={showMerges} onClick={() => setShowMerges((value) => !value)}>
            {merges === 1
              ? t(showMerges ? "changelogMergesShownOne" : "changelogMergesHiddenOne")
              : t(showMerges ? "changelogMergesShownMany" : "changelogMergesHiddenMany", { n: merges })}
          </button>
        ) : null}
      </div>
      {days.length === 0 ? <p className="journal-empty">{t("changelogNoCommits")}</p> : null}
      {days.map((day) => (
        <section key={day.label} className="clog-day">
          <h3 className="clog-day-label">{day.label}</h3>
          <ul className="clog-list">
            {day.commits.map((commit) => {
              const type = commit.merge ? t("commitTypeMerge") : commit.type ? t(TYPE_KEYS[commit.type]) : "";
              return (
                <li key={commit.hash} className="clog-item">
                  <button type="button" className="clog-line" aria-expanded={open === commit.hash} onClick={() => setOpen((current) => (current === commit.hash ? null : commit.hash))}>
                    <span className="clog-type">{type}</span>
                    <span className="clog-subject">{commit.subject}</span>
                    <span className="clog-meta">
                      {commit.toShip ? `${t("changelogToShipOne")} · ` : ""}
                      {commit.unpushed ? `${t("changelogNotPushed")} · ` : ""}
                      {commit.short} · {formatRelativeTime(commit.at, lang, nowMs)}
                    </span>
                  </button>
                  {open === commit.hash ? (
                    <div className="clog-detail">
                      <p>
                        {t("changelogAuthor")}
                        {labelColon(lang)}
                        {commit.author} · {new Date(commit.at).toLocaleString(locale)}
                      </p>
                      {commit.scope ? (
                        <p>
                          {t("changelogScope")}
                          {labelColon(lang)}
                          {commit.scope}
                        </p>
                      ) : null}
                      {commit.body ? <pre className="clog-body">{commit.body}</pre> : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {more > 0 ? <p className="report-count">{more === 1 ? t("changelogMoreOne") : t("changelogMoreMany", { n: more })}</p> : null}
    </div>
  );
};
