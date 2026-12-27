import React, { useEffect, useRef, useState } from "react";
import {
  reportDeepLink,
  routineEntryLine,
  routineEntryReason,
  routineFill,
  routineHead,
  routineLinksLine,
  routinePatchWords,
  routineWhen,
  routineWords,
  sortedRoutineProposals,
  type RoutineEntry,
  type RoutineLinkCheck,
  type RoutinePageModel,
  type RoutineProposalState,
  type RoutineStateKind,
} from "@thinnytt/shared";
import { copyText } from "../api";
import { AGENT_LABELS, useLang, useT } from "../i18n";
import type { RoutinePageHost } from "../useRoutinePage";
import { ReportDocument } from "./chat/ReportDocument";
import { IconChevron, IconFile } from "./Icons";

/** How long the button of the link says it was copied. */
const LINK_COPIED_MS = 4000;

/** The colour of the state of a run among those of the console; the state of a task is that of its last run. */
export function routineStateToken(state: RoutineStateKind): string {
  switch (state) {
    case "running":
      return "running";
    case "waiting":
    case "pending":
      return "waiting";
    case "done":
    case "unchanged":
      return "completed";
    case "failed":
    case "unfinished":
    case "missed":
      return "error";
    default:
      return "idle";
  }
}

/** The colour of the state of a proposal among those of the console. */
export function routineProposalToken(state: RoutineProposalState): string {
  switch (state) {
    case "proposed":
      return "waiting";
    case "accepted":
      return "running";
    case "done":
      return "completed";
    case "failed":
      return "error";
    default:
      return "idle";
  }
}

/** True when the page of a run can be asked for by hand: its order ended and wrote none. */
export function routineCanAsk(entry: RoutineEntry): boolean {
  return (
    !entry.hasPage &&
    (entry.outcome === "pending" || entry.outcome === "silent" || entry.outcome === "unfinished")
  );
}

interface RoutinePageProps {
  /** The page of the task and what the reader asks of it. */
  host: RoutinePageHost;
  model: RoutinePageModel;
  /** Why the page could not be read again, when it could not: what was read stays, the failure is said at the foot. */
  error?: string | null;
  /** The session the page is read from: the link that would open it again is left out. */
  sessionId?: string | null;
  /** Opens a session of one of the runs of the task, or the one that builds an improvement. */
  onOpenSession?: (sessionId: string) => void;
  /** Opens the transcript of the session on the answer of its last turn. */
  onSeeDetail?: () => void;
}

/** The mark of a state, drawn as the checklist of the console draws it. */
const Mark: React.FC<{ token: string }> = ({ token }) => (
  <i className={`routine-mark is-${token}`} aria-hidden="true" />
);

const AnnexSummary: React.FC<{ label: string }> = ({ label }) => (
  <summary>
    <IconChevron size={12} className="disclosure-chevron" />
    {label}
  </summary>
);

/** What the daemon read of the links of a page, under it; nothing before the first reading or when the page has no link. */
const LinksLine: React.FC<{ links: RoutineLinkCheck | null }> = ({ links }) => {
  const lang = useLang();
  const line = routineLinksLine(links, lang);
  return line === null ? null : <p className="routine-note">{line}</p>;
};

/**
 * The page of a scheduled task, as its file on the disk reads: the state of the task and its
 * figures, the page its last run wrote and what changed since the page before, the history of its
 * runs, and the improvements proposed for it, which the reader validates or refuses from here.
 * The model is the one the daemon writes the file from, so the two never disagree on a figure or
 * a date. A run picked in the history takes the place of the current page until the reader comes
 * back to it.
 */
export const RoutinePage: React.FC<RoutinePageProps> = ({
  host,
  model,
  error = null,
  sessionId = null,
  onOpenSession,
  onSeeDetail,
}) => {
  const t = useT();
  const lang = useLang();
  // The link of the page, copied for a moment: the button says it until the reader has pasted it.
  const [linkCopied, setLinkCopied] = useState(false);
  const linkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (linkTimer.current) window.clearTimeout(linkTimer.current);
    },
    [],
  );
  const copyLink = async () => {
    if (!(await copyText(reportDeepLink(model.schedule.id)))) return;
    setLinkCopied(true);
    if (linkTimer.current) window.clearTimeout(linkTimer.current);
    linkTimer.current = setTimeout(() => setLinkCopied(false), LINK_COPIED_MS);
  };
  const words = routineWords(lang);
  const schedule = model.schedule;
  const head = routineHead({ model, lang, agentName: AGENT_LABELS[schedule.agentType] });
  const latest = model.latest;
  const picked =
    host.pickedId === null ? null : (model.entries.find((entry) => entry.id === host.pickedId) ?? null);
  const pickedRun = picked !== null && host.run !== null && host.run.entry.id === picked.id ? host.run : null;
  const shown =
    picked ?? (model.current !== null ? (model.entries.find((entry) => entry.id === model.current?.runId) ?? null) : null);

  const askButton = (entry: RoutineEntry) =>
    routineCanAsk(entry) ? (
      <div className="report-actions">
        <button
          type="button"
          className="btn btn-sm"
          disabled={host.asking !== null}
          onClick={() => host.askPage(entry.id)}
        >
          {host.asking === entry.id ? t("loadingDiff") : t("routineAskPage")}
        </button>
      </div>
    ) : null;

  // A run that waits for its page says when ThinnyTT wakes the task, or that nothing is planned.
  const wake =
    latest && (latest.outcome === "pending" || latest.outcome === "unfinished" || latest.outcome === "silent") ? (
      <section className="routine-section">
        <p className="routine-note">
          {latest.outcome === "unfinished"
            ? words.outcome.unfinished
            : latest.outcome === "silent"
              ? words.state.silent
              : latest.wakeAt
                ? routineFill(words.wakePlanned, { when: routineWhen(latest.wakeAt, lang) })
                : words.noWake}
          {latest.pending?.note ? ` · ${latest.pending.note}` : ""}
        </p>
        {askButton(latest)}
      </section>
    ) : null;

  const changes = (() => {
    if (model.current === null || model.changes === null) return null;
    const { added, removed } = model.changes;
    return (
      <section className="routine-section">
        <h2 className="report-opener">
          {routineFill(words.changes, { when: routineWhen(model.changes.previousAt, lang) })}
        </h2>
        {added.length === 0 && removed.length === 0 ? (
          <p className="routine-note">
            {latest?.outcome === "unchanged" ? words.changesSame : words.changesNone}
          </p>
        ) : (
          <>
            <p className="routine-meta">
              {added.length} {words.added}, {removed.length} {words.removed}
            </p>
            {added.length > 0 && (
              <details className="report-annex" open>
                <AnnexSummary label={words.added} />
                <ul className="routine-changes is-added">
                  {added.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              </details>
            )}
            {removed.length > 0 && (
              <details className="report-annex">
                <AnnexSummary label={words.removed} />
                <ul className="routine-changes is-removed">
                  {removed.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </section>
    );
  })();

  const proposals = sortedRoutineProposals(model.proposals);

  return (
    <div className="report is-routine">
      <header className="routine-head">
        <p className="routine-kicker">{head.kicker}</p>
        <p className="routine-state">
          <Mark token={routineStateToken(model.state)} />
          <span className={`t-${routineStateToken(model.state)}`}>{head.state}</span>
          <span>{head.lastRun}</span>
          <span>{head.nextRun}</span>
        </p>
        <dl className="routine-figures">
          {head.figures.map((figure) => (
            <div key={figure.id} className="routine-figure">
              <dt>{figure.label}</dt>
              <dd>{figure.value}</dd>
            </div>
          ))}
        </dl>
        <details className="report-annex">
          <AnnexSummary label={words.order} />
          <p className="routine-answer">{schedule.prompt}</p>
        </details>
        <div className="routine-file">
          <IconFile size={12} />
          <code className="routine-path" title={model.file.path}>
            {model.file.path}
          </code>
          <div className="routine-file-actions">
            <button
              type="button"
              className="mini-btn"
              disabled={!model.file.written}
              title={model.file.written ? undefined : t("routineFileMissing")}
              onClick={() => host.showFile("finder")}
            >
              {t("routineShowInFinder")}
            </button>
            <button
              type="button"
              className="mini-btn"
              disabled={!model.file.written}
              title={model.file.written ? undefined : t("routineFileMissing")}
              onClick={() => host.showFile("browser")}
            >
              {t("routineOpenInBrowser")}
            </button>
            <button type="button" className="mini-btn" title={t("routineCopyLinkTitle")} onClick={() => void copyLink()}>
              {linkCopied ? t("routineLinkCopied") : t("routineCopyLink")}
            </button>
          </div>
        </div>
      </header>

      {picked !== null ? (
        <section className="routine-section">
          <h2 className="report-opener">
            {routineFill(words.entryPage, { when: routineWhen(picked.launchedAt, lang) })}
            {picked.manual ? ` · ${words.manual}` : ""}
          </h2>
          <p className="routine-state">
            <Mark token={routineStateToken(picked.outcome)} />
            <span className={`t-${routineStateToken(picked.outcome)}`}>{words.outcome[picked.outcome]}</span>
          </p>
          {routineEntryReason(picked, lang) !== null && (
            <p
              className={`routine-reason${
                picked.outcome === "failed" || picked.outcome === "unfinished" || picked.outcome === "missed"
                  ? " is-bad"
                  : ""
              }`}
            >
              {routineEntryReason(picked, lang)}
            </p>
          )}
          {pickedRun === null ? (
            <p className="inspector-empty-note">{t("loadingDiff")}</p>
          ) : pickedRun.reportHtml !== "" ? (
            <>
              <ReportDocument html={pickedRun.reportHtml} title={t("routineFrame")} />
              <LinksLine links={pickedRun.links} />
            </>
          ) : pickedRun.answer !== null && pickedRun.answer !== "" ? (
            <p className="routine-answer">{pickedRun.answer}</p>
          ) : (
            <p className="routine-note">{words.noPage}</p>
          )}
          {pickedRun !== null && pickedRun.recap !== "" && (
            <details className="report-annex">
              <AnnexSummary label={words.recap} />
              <div className="report-recap-lines">
                {pickedRun.recap.split("\n").map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
              </div>
            </details>
          )}
          {askButton(picked)}
          <div className="report-actions">
            <button type="button" className="btn btn-sm" onClick={() => host.pick(null)}>
              {t("routineBackToCurrent")}
            </button>
          </div>
        </section>
      ) : (
        <>
          {wake}
          {model.current !== null ? (
            <section className="routine-section">
              <h2 className="report-opener">
                {routineFill(words.page, { when: routineWhen(model.current.at, lang) })}
              </h2>
              <ReportDocument html={model.current.reportHtml} title={t("routineFrame")} />
              <LinksLine links={model.links} />
              {model.current.recap !== "" && (
                <details className="report-annex">
                  <AnnexSummary label={words.recap} />
                  <div className="report-recap-lines">
                    {model.current.recap.split("\n").map((line, index) => (
                      <p key={index}>{line}</p>
                    ))}
                  </div>
                </details>
              )}
              {onSeeDetail && (
                <div className="report-actions">
                  <button type="button" className="btn btn-sm" onClick={onSeeDetail}>
                    {t("recapSeeDetail")}
                  </button>
                </div>
              )}
            </section>
          ) : latest && model.latestAnswer ? (
            <section className="routine-section">
              <p className="routine-answer">{model.latestAnswer}</p>
            </section>
          ) : null}
          {changes}
        </>
      )}

      <section className="routine-section">
        <h2 className="report-opener">
          {model.truncated ? `${words.history} (${routineFill(words.truncated, { n: model.counts.runs })})` : words.history}
        </h2>
        {model.entries.length === 0 ? (
          <p className="routine-note">{words.state.never}</p>
        ) : (
          <ol className="routine-history">
            {model.entries.map((entry) => {
              const token = routineStateToken(entry.outcome);
              const isShown = shown !== null && shown.id === entry.id;
              return (
                <li key={entry.id} className={isShown ? "is-on" : ""}>
                  <button
                    type="button"
                    className="routine-row"
                    aria-current={isShown ? "true" : undefined}
                    onClick={() => host.pick(isShown ? null : entry.id)}
                  >
                    <Mark token={token} />
                    <span className="routine-when">{routineWhen(entry.launchedAt, lang)}</span>
                    <span className={`routine-outcome t-${token}`}>{words.outcome[entry.outcome]}</span>
                    {entry.manual && <span className="routine-when">{words.manual}</span>}
                    <span className="routine-line-text">{routineEntryLine(entry, lang)}</span>
                  </button>
                  {entry.sessionId !== null && entry.sessionId !== sessionId && onOpenSession && (
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => onOpenSession(entry.sessionId ?? "")}
                    >
                      {t("routineOpenSession")}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="routine-section">
        <h2 className="report-opener">{words.proposals}</h2>
        {proposals.length === 0 ? (
          <p className="routine-note">{words.proposalsNone}</p>
        ) : (
          <div className="routine-cards">
            {proposals.map((proposal) => {
              const token = routineProposalToken(proposal.state);
              const patch = proposal.patch ? routinePatchWords(proposal.patch, lang) : [];
              return (
                <article key={proposal.id} className="routine-card">
                  <h3 className="routine-card-title">{proposal.title}</h3>
                  <p className="routine-meta">
                    {words.source[proposal.source]} · {routineWhen(proposal.createdAt, lang)} ·{" "}
                    <span className={`t-${token}`}>{words.proposalState[proposal.state]}</span>
                    {proposal.decidedAt
                      ? ` · ${routineFill(words.decided, { when: routineWhen(proposal.decidedAt, lang) })}`
                      : ""}
                  </p>
                  {proposal.why !== "" && <p className="routine-text">{proposal.why}</p>}
                  {proposal.order !== "" && (
                    <details className="report-annex">
                      <AnnexSummary label={words.onValidation} />
                      <p className="routine-answer">{proposal.order}</p>
                    </details>
                  )}
                  {proposal.acceptance.length > 0 && (
                    <>
                      <p className="routine-meta">{words.criteria}</p>
                      <ol className="routine-criteria">
                        {proposal.acceptance.map((criterion, index) => (
                          <li key={index}>{criterion}</li>
                        ))}
                      </ol>
                    </>
                  )}
                  {proposal.verifyCommand !== null && (
                    <>
                      <p className="routine-meta">{words.verify}</p>
                      <pre className="routine-command">{proposal.verifyCommand}</pre>
                    </>
                  )}
                  {patch.length > 0 && (
                    <>
                      <p className="routine-meta">{words.changesTask}</p>
                      <ul className="routine-criteria">
                        {patch.map((line, index) => (
                          <li key={index}>{line}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {/* One whose launch stopped from outside came back to waiting: it says why. One that failed is decided again. */}
                  {proposal.state === "failed" && <p className="routine-note">{t("routineFailedAgain")}</p>}
                  {proposal.state === "proposed" && proposal.sessionId !== null && (
                    <p className="routine-note">{t("routineStoppedOutside")}</p>
                  )}
                  {proposal.state === "proposed" || proposal.state === "failed" ? (
                    <div className="routine-decide">
                      <button
                        type="button"
                        className="btn btn-sm btn-go"
                        title={proposal.state === "failed" ? t("routineValidateAgainTitle") : t("routineValidateTitle")}
                        disabled={host.deciding !== null}
                        onClick={() => host.decide(proposal.id, "accept")}
                      >
                        {proposal.state === "failed" ? t("routineValidateAgain") : t("routineValidate")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={host.deciding !== null}
                        onClick={() => host.decide(proposal.id, "refuse")}
                      >
                        {t("routineRefuse")}
                      </button>
                      {/* A session was launched for it: the one that stopped, or that failed, can be read. */}
                      {proposal.sessionId !== null && onOpenSession && (
                        <button
                          type="button"
                          className="mini-btn"
                          title={t("routineSessionOf")}
                          onClick={() => onOpenSession(proposal.sessionId ?? "")}
                        >
                          {t("routineOpenSession")}
                        </button>
                      )}
                    </div>
                  ) : proposal.sessionId !== null && onOpenSession ? (
                    <div className="routine-decide">
                      <button
                        type="button"
                        className="mini-btn"
                        title={t("routineSessionOf")}
                        onClick={() => onOpenSession(proposal.sessionId ?? "")}
                      >
                        {t("routineOpenSession")}
                      </button>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {error !== null && (
        <p className="routine-note t-error">
          {t("routineReadFailed")} {error}
        </p>
      )}
      <footer className="report-sign">{routineFill(words.updated, { when: routineWhen(model.updatedAt, lang) })}</footer>
    </div>
  );
};
