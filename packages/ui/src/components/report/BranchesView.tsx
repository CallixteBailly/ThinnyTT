import React, { useEffect, useState } from "react";
import { isValidBranchName, type BranchInfo, type ProjectBranches, type ProductionSource, type ProjectRecord } from "@thinnytt/shared";
import { api, openExternalUrl } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { IconChevron } from "../Icons";
import { ConsoleSelect, type ConsoleSelectOption } from "../ConsoleSelect";

export interface BranchesViewProps {
  project: ProjectRecord;
  branches: ProjectBranches | null;
  error: string | null;
  /** Reads the branches again. */
  onRefresh: () => void;
  /** Asks the tab to show the changelog filtered on what is left to ship. */
  onShowToShip: () => void;
}

export type BranchWrite =
  | { kind: "create"; name: string; from?: string }
  | { kind: "switch"; name: string }
  | { kind: "push"; name: string }
  | { kind: "delete"; name: string }
  | { kind: "fetch" };

/** Sends a write on the branches: the answer holds the branches as they are now, or git's words. */
export async function sendBranchWrite(projectId: string, write: BranchWrite): Promise<{ branches: ProjectBranches | null; error: string | null }> {
  try {
    const res =
      write.kind === "create"
        ? await api.createProjectBranch(projectId, { name: write.name, from: write.from })
        : write.kind === "switch"
          ? await api.switchProjectBranch(projectId, write.name)
          : write.kind === "push"
            ? await api.pushProjectBranch(projectId, write.name)
            : write.kind === "delete"
              ? await api.deleteProjectBranch(projectId, write.name)
              : await api.fetchProjectBranches(projectId);
    return { branches: res.branches, error: null };
  } catch (err) {
    return { branches: null, error: err instanceof Error ? err.message : String(err) };
  }
}

const SOURCE_KEYS = {
  setting: "branchesSourceSetting",
  "remote-head": "branchesSourceRemoteHead",
  main: "branchesSourceMain",
  master: "branchesSourceMain",
  upstream: "branchesSourceUpstream",
} as const satisfies Record<ProductionSource, string>;

/** The section Branches: the production, the build in service, the branches and their actions. */
export const BranchesView: React.FC<BranchesViewProps> = ({ project, branches, error, onRefresh, onShowToShip }) => {
  const t = useT();
  const lang = useLang();
  const locale = lang === "fr" ? "fr-FR" : "en-US";
  const [busy, setBusy] = useState(false);
  const [patching, setPatching] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [shown, setShown] = useState<ProjectBranches | null>(null);
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const data = shown ?? branches;

  // The answer of a write is shown at once, until the read it asks for lands.
  useEffect(() => {
    setShown(null);
  }, [branches]);

  const run = async (write: BranchWrite): Promise<void> => {
    setBusy(true);
    setFailure(null);
    const answer = await sendBranchWrite(project.id, write);
    setBusy(false);
    if (answer.error) setFailure(answer.error);
    // The branches answered are shown at once, until the read asked for below lands and replaces them.
    if (answer.branches) {
      setShown(answer.branches);
      setConfirm(null);
      onRefresh();
    }
  };

  if (error) {
    return (
      <div className="strips-empty">
        <strong>{t("branchesUnavailable")}</strong>
        <span>{error}</span>
      </div>
    );
  }
  // The first read runs nine git commands or so: the section says that it reads instead of staying blank.
  if (!data) return <p className="journal-empty">{t("reportReading")}</p>;
  // The repository is there, but a read of git failed: the words of git, never the line of a folder without git.
  if (data.readError) {
    return (
      <div className="strips-empty">
        <strong>{t("branchesUnavailable")}</strong>
        <span>{data.readError}</span>
      </div>
    );
  }
  if (!data.isRepo) return <p className="journal-empty">{t("changelogNoRepo")}</p>;

  const nowMs = Date.now();
  const everyName = [...data.local.map((branch) => branch.name), ...data.remote.map((branch) => branch.name)];
  const productionOptions: ConsoleSelectOption[] = [{ value: "", label: t("branchesProductionAuto") }, ...everyName.map((value) => ({ value, label: value }))];
  const fromOptions: ConsoleSelectOption[] = [{ value: "", label: t("branchesFromCurrent") }, ...data.local.map((branch) => ({ value: branch.name, label: branch.name }))];
  const nameInvalid = name.length > 0 && !isValidBranchName(name);
  const locked = busy || !data.canSwitch.ok;
  const inService = data.inService;

  return (
    <div className="brs">
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
      {/* What keeps the branches still is said once, as a notice: it blocks the writes below. */}
      {data.canSwitch.ok ? null : (
        <div className="notice notice-warn">
          <p>{data.canSwitch.busySessions === 1 ? t("branchesBusyOne") : t("branchesBusyMany", { n: data.canSwitch.busySessions })}</p>
          {data.canSwitch.busy.length > 0 ? <p>{t("branchesBusyNames", { names: data.canSwitch.busy.join(", ") })}</p> : null}
        </div>
      )}

      <section className="journal-section" aria-labelledby="brs-production">
        <h2 id="brs-production" className="journal-head">{t("branchesProductionHead")}</h2>
        <div className="brs-production">
          <p className="brs-line">
            {data.production.ref ? (
              <>
                <b>{data.production.ref}</b>
                {data.production.source ? ` · ${t(SOURCE_KEYS[data.production.source])}` : ""}
                {data.production.head ? ` · ${data.production.head.short} · ${formatRelativeTime(data.production.head.at, lang, nowMs)}` : ""}
              </>
            ) : (
              t("changelogProductionNone")
            )}
          </p>
          <div className="brs-set">
            <span>{t("branchesProductionSet")}</span>
            <ConsoleSelect
              value={project.productionBranch ?? ""}
              options={productionOptions}
              disabled={busy || patching}
              ariaLabel={t("branchesProductionSet")}
              onChange={(value) => {
                setPatching(true);
                void api
                  .updateProject(project.id, { productionBranch: value || null })
                  .then(
                    () => onRefresh(),
                    (err) => setFailure(err instanceof Error ? err.message : String(err)),
                  )
                  .finally(() => setPatching(false));
              }}
            />
          </div>
        </div>
        {data.toShip !== null || data.behind !== null ? (
          <div className="brs-counts">
            {/* Nothing to ship filters the changelog on nothing: the button waits for a commit to ship. */}
            {data.toShip !== null && data.toShip > 0 ? (
              <button type="button" className="mini-btn" onClick={onShowToShip}>
                {t("branchesToShip", { n: data.toShip })}
              </button>
            ) : null}
            {data.behind !== null ? <span>{t("branchesBehind", { n: data.behind })}</span> : null}
          </div>
        ) : null}
        {inService ? (
          <p className="brs-service">
            {t("branchesInServiceHead")}
            {labelColon(lang)}
            {inService.builtAt ? t("branchesInServiceBuilt", { date: new Date(inService.builtAt).toLocaleString(locale) }) : ""}
            {inService.commit ? ` · ${t("branchesInServiceCommit", { commit: inService.commit.slice(0, 7) })}` : ""}
            {` · ${inService.dirty ? t("branchesInServiceDirty") : t("branchesInServiceClean")}`}
            {inService.commitsSince !== null
              ? ` · ${inService.commitsSince === 1 ? t("branchesInServiceSinceOne") : t("branchesInServiceSinceMany", { n: inService.commitsSince })}`
              : ""}
          </p>
        ) : null}
      </section>

      <section className="journal-section" aria-labelledby="brs-new">
        <h2 id="brs-new" className="journal-head">{t("branchesNewHead")}</h2>
        <div className="brs-form">
          <label className="brs-field">
            <span>{t("branchesNameLabel")}</span>
            <input className="brs-input" value={name} disabled={locked} aria-label={t("branchesNameLabel")} aria-invalid={nameInvalid} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="brs-field">
            <span>{t("branchesFromLabel")}</span>
            <ConsoleSelect value={from} options={fromOptions} disabled={busy} ariaLabel={t("branchesFromLabel")} onChange={setFrom} />
          </label>
          <button
            type="button"
            className="btn btn-sm"
            disabled={locked || nameInvalid || name.trim().length === 0}
            onClick={() => void run({ kind: "create", name: name.trim(), from: from || undefined }).then(() => setName(""))}
          >
            {t("branchesCreate")}
          </button>
          {nameInvalid ? <span className="brs-hint">{t("branchesNameInvalid")}</span> : null}
          <button type="button" className="btn btn-sm brs-fetch" disabled={busy} onClick={() => void run({ kind: "fetch" })}>
            {t("branchesFetch")}
          </button>
        </div>
      </section>

      <section className="journal-section" aria-labelledby="brs-local">
        <h2 id="brs-local" className="journal-head">
          {t("branchesLocalHead")}
          <span className="report-count">{data.local.length}</span>
        </h2>
        {data.local.length === 0 ? <p className="journal-empty">{t("reportNone")}</p> : null}
        <ul className="clog-list">
          {data.local.map((branch) => (
            <BranchRow
              key={branch.name}
              branch={branch}
              pullRequestUrl={branch.isCurrent ? data.pullRequestUrl : null}
              canSwitch={data.canSwitch.ok}
              busy={busy}
              confirm={confirm}
              nowMs={nowMs}
              onConfirm={setConfirm}
              onWrite={(write) => void run(write)}
            />
          ))}
        </ul>
      </section>

      {data.remote.length > 0 ? (
        <section className="journal-section" aria-labelledby="brs-remote">
          <h2 id="brs-remote" className="journal-head">{t("branchesRemoteHead")}</h2>
          <details>
            <summary className="brs-summary">
              <IconChevron size={14} className="ptab-chevron" />
              {t(data.remote.length === 1 ? "branchesRemoteShowOne" : "branchesRemoteShowMany", { n: data.remote.length })}
            </summary>
            <ul className="clog-list">
              {data.remote.map((branch) => (
                <li key={branch.name} className="clog-item">
                  <div className="brs-remote-row">
                    <span className="brs-name">{branch.name}</span>
                    <span className="clog-meta">{branch.head ? `${branch.head.short} · ${formatRelativeTime(branch.head.at, lang, nowMs)}` : ""}</span>
                    <button type="button" className="mini-btn" disabled={locked} onClick={() => void run({ kind: "switch", name: branch.name })}>
                      {t("branchesFollow")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        </section>
      ) : null}
    </div>
  );
};

const BranchRow: React.FC<{
  branch: BranchInfo;
  pullRequestUrl: string | null;
  canSwitch: boolean;
  busy: boolean;
  confirm: string | null;
  nowMs: number;
  onConfirm: (name: string | null) => void;
  onWrite: (write: BranchWrite) => void;
}> = ({ branch, pullRequestUrl, canSwitch, busy, confirm, nowMs, onConfirm, onWrite }) => {
  const t = useT();
  const lang = useLang();
  const marks = [branch.isCurrent ? t("branchesCurrent") : null, branch.isProduction ? t("branchesProductionMark") : null, branch.merged ? t("branchesMerged") : null].filter(Boolean);
  const distance =
    branch.upstream && branch.ahead !== null && branch.behind !== null ? t("branchesDistance", { ahead: branch.ahead, behind: branch.behind, name: branch.upstream }) : t("branchesNoUpstream");
  const last = branch.head ? `${branch.head.short} · ${formatRelativeTime(branch.head.at, lang, nowMs)}` : "";
  const deletable = branch.merged === true && !branch.isCurrent && !branch.isProduction;

  return (
    <li className="clog-item">
      <div className="brs-row">
        <div className="brs-main">
          <div>
            <span className="brs-name">{branch.name}</span>
            {marks.length > 0 ? <span className="brs-marks"> · {marks.join(" · ")}</span> : null}
          </div>
          <div className="clog-meta">{[distance, last].filter(Boolean).join(" · ")}</div>
          {branch.head?.subject ? <div className="brs-subject">{branch.head.subject}</div> : null}
        </div>
        <div className="brs-actions">
          {pullRequestUrl ? (
            <button type="button" className="mini-btn" onClick={() => openExternalUrl(pullRequestUrl)}>
              {t("branchesPullRequest")}
            </button>
          ) : null}
          {!branch.isCurrent ? (
            <button type="button" className="mini-btn" disabled={busy || !canSwitch} onClick={() => onWrite({ kind: "switch", name: branch.name })}>
              {t("branchesActivate")}
            </button>
          ) : null}
          <button type="button" className="mini-btn" disabled={busy} onClick={() => onWrite({ kind: "push", name: branch.name })}>
            {t("branchesPush")}
          </button>
          {deletable ? (
            <button
              type="button"
              className={`mini-btn${confirm === branch.name ? " btn-danger" : ""}`}
              disabled={busy}
              onClick={() => (confirm === branch.name ? onWrite({ kind: "delete", name: branch.name }) : onConfirm(branch.name))}
            >
              {confirm === branch.name ? t("branchesConfirmDelete") : t("branchesDelete")}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
};
