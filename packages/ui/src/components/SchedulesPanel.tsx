import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentMatrixEntry,
  AgentType,
  ProjectRecord,
  ScheduleIdea,
  ScheduleRecord,
  ScheduleRun,
  ScheduleTarget,
  ScheduleTiming,
} from "@thinnytt/shared";
import { api, type CreateScheduleInput, type UiSession } from "../api";
import { AGENT_LABELS, labelColon, useLang, useT, type Translate } from "../i18n";
import { ntr } from "../nodStrings";
import { formatRelativeTime, sessionSummaryLine } from "../projectUtils";
import { failureLine } from "../failureLine";
import {
  describeNextRun,
  describeRun,
  describeRunReason,
  describeTarget,
  describeTiming,
  runStatusClass,
  shortWeekday,
} from "../scheduleLabels";
import { goalFromForm, timingFromForm } from "../scheduleForm";
import { goalFields, type GoalDefaults } from "../goalForm";
import { GoalFields } from "./GoalFields";
import { formatUsd } from "./UsagePanel";
import { ConsoleSelect, type ConsoleSelectOption } from "./ConsoleSelect";

export interface SchedulePrefill {
  title?: string;
  prompt: string;
  agentType?: AgentType;
  projectId?: string | null;
  cwd?: string | null;
  timing?: ScheduleTiming;
  target?: ScheduleTarget;
}

export interface SchedulesPanelProps {
  goalDefaults?: GoalDefaults;
  schedules: ScheduleRecord[];
  projects: ProjectRecord[];
  defaultAgent: AgentType;
  /** The scheduled tasks changed (a run just happened, a change from here): reload them. */
  onChanged: () => void | Promise<void>;
  onError: (message: string) => void;
  /** Every session, to show the recap of the last run of a task. */
  sessions?: UiSession[];
  /** Opens a session on its report; the time of a launch opens the run of that launch. */
  onOpenSession?: (sessionId: string, launchedAt?: string) => void;
  /** Opens the page of a task: the session of its last run, on its report tab. */
  onOpenPage?: (scheduleId: string) => void;
  /** The project picked in the rail, when there is one: the creation form opens on it. */
  railProjectId?: string | null;
  /** Suggested schedule ideas (curated, project-aware, conversation-mined). */
  ideas?: ScheduleIdea[];
  /** Optional prefill (for example from "Schedule this task" on a session). */
  prefill?: SchedulePrefill | null;
  onClearPrefill?: () => void;
}

type RhythmKind = ScheduleTiming["kind"];
const CUSTOM_FOLDER = "__custom__";
/** A task about an application rather than a folder: it runs in the workspace of ThinnyTT. */
export const NO_PROJECT = "__none__";
const AGENT_TYPES: readonly AgentType[] = ["thinny", "claude", "zcode", "hermes", "acp"];

/** The agents a scheduled task may run, the built-in agent first. Pure, so it stays easy to test. */
export function scheduleAgentOptions(t: Translate): ConsoleSelectOption[] {
  return AGENT_TYPES.map((type) => ({
    value: type,
    label: type === "acp" ? t("acpCustomLabel") : AGENT_LABELS[type],
  }));
}

/**
 * True when the agent a task would run cannot receive Computer Use, as its adapter declares it in
 * the matrix of the agents. Null when the matrix was not read: no hint shows, and the form is
 * never held back.
 */
export function scheduleAgentLacksComputerUse(
  matrix: readonly AgentMatrixEntry[] | null,
  agentType: AgentType,
): boolean {
  if (!matrix) return false;
  const agent = matrix.find((entry) => entry.agentType === agentType);
  return agent !== undefined && agent.capabilities.mcpServers === false;
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
const RUNS_SHOWN = 8;

/**
 * The project the creation form opens on: the one picked in the rail when there is one,
 * else the "no project" option. Pure, so it stays easy to test.
 */
export function initialProjectChoice(
  projects: ReadonlyArray<{ id: string }>,
  railProjectId?: string | null
): string {
  if (railProjectId && projects.some((project) => project.id === railProjectId)) return railProjectId;
  return NO_PROJECT;
}

/** "03/12/2026 18:30" for a run, in the interface language. */
function runClock(iso: string, lang: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A run of the history of a task: it opens the page of its session, on the report of that run. */
export const ScheduleRunLine: React.FC<{
  run: ScheduleRun;
  onOpenSession?: (sessionId: string, launchedAt?: string) => void;
}> = ({ run, onOpenSession }) => {
  const t = useT();
  const lang = useLang();
  const sessionId = run.sessionId;
  // A run missed while the app was closed is told by the interface, not in the words of the daemon.
  const reason = describeRunReason(run, lang);
  return (
    <li>
      <span className="sched-run-time">{runClock(run.scheduledFor, lang)}</span>
      <span className={runStatusClass(run)}>{describeRun(run, lang)}</span>
      {reason && <span className="sched-run-error">{reason}</span>}
      {sessionId && onOpenSession && (
        <button type="button" className="mini-btn" onClick={() => onOpenSession(sessionId, run.createdAt)}>
          {t("open")}
        </button>
      )}
    </li>
  );
};

interface ScheduleRowProps {
  schedule: ScheduleRecord;
  /** Where the task runs: the project name, its folder, or the workspace. */
  where: { text: string; missing: boolean };
  onChange: () => void | Promise<void>;
  onError: (message: string) => void;
  onEdit?: (schedule: ScheduleRecord) => void;
  /** The session of the last run, when it is still listed. */
  lastSession?: UiSession;
  onOpenSession?: (sessionId: string, launchedAt?: string) => void;
  /** Opens the page of the task in the session of its last run. */
  onOpenPage?: (scheduleId: string) => void;
}

const ScheduleRow: React.FC<ScheduleRowProps> = ({
  schedule,
  where,
  onChange,
  onError,
  onEdit,
  lastSession,
  onOpenSession,
  onOpenPage,
}) => {
  const t = useT();
  const lang = useLang();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [runs, setRuns] = useState<ScheduleRun[] | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      await onChange();
    } catch (error) {
      onError(error instanceof Error ? error.message : t("scheduleUpdateFailed"));
    } finally {
      setBusy(false);
    }
  };

  const toggleHistory = async () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next && runs === null) {
      try {
        setRuns(await api.listScheduleRuns(schedule.id));
      } catch (error) {
        onError(error instanceof Error ? error.message : t("scheduleUpdateFailed"));
      }
    }
  };

  return (
    <article className={`sched-row${schedule.enabled ? "" : " is-paused"}`} aria-label={schedule.title}>
      <div className="sched-main">
        <h3 className="sched-title">{schedule.title}</h3>
        <span className={`sched-state ${schedule.enabled ? "t-completed" : "t-idle"}`}>
          {describeNextRun(schedule, lang)}
        </span>
        <p className="sched-prompt">{schedule.prompt}</p>
        <p className="sched-meta">
          {AGENT_LABELS[schedule.agentType]} · {describeTiming(schedule.timing, lang)} ·{" "}
          {describeTarget(schedule.target, lang)} · {where.text}
          {schedule.onlyWhenChanged && (
            <>
              {" · "}
              {ntr(lang, "scheduleOnlyWhenChangedBadge")}
            </>
          )}
        </p>
        {/* A folder that is gone is said on its own line: inside the grey line, its red read as part of the place */}
        {where.missing && (
          <p className="sched-meta t-error">
            {t("scheduleFolderMissing")}
            {labelColon(lang)}
            {where.text}
          </p>
        )}
        {schedule.lastRunAt && (
          <p className="sched-meta">
            {t("scheduleLast")}
            {labelColon(lang)}
            {formatRelativeTime(schedule.lastRunAt, lang)}
            {" · "}
            {t("scheduleRunsCount", { n: schedule.runCount })}
          </p>
        )}
        {lastSession && (lastSession.lastSummary.trim() !== "" || failureLine(lastSession, lang)) && (
          <div className="sched-last">
            <p className="sched-meta">
              {t(lastSession.recapAt ? "scheduleLastReport" : "scheduleLastResult")}
              {labelColon(lang)}
              {failureLine(lastSession, lang) ?? sessionSummaryLine(lastSession, lang)}
            </p>
            {onOpenSession && (
              <button type="button" className="mini-btn" onClick={() => onOpenSession(lastSession.id)}>
                {t(lastSession.recapAt ? "reportOpen" : "open")}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="sched-actions">
        {/* The page of the task leads the actions: it is what the task produces. A task that never
            reached a session has none to open there, and its button stays off. */}
        {onOpenPage && (
          <button
            type="button"
            className="mini-btn"
            disabled={!schedule.lastSessionId && !schedule.sessionId}
            onClick={() => onOpenPage(schedule.id)}
          >
            {t("routinePageTab")}
          </button>
        )}
        <button
          type="button"
          /* The action that restarts a paused routine is the one that moves things forward: the go fill, as on an idea card */
          className={`mini-btn${schedule.enabled ? "" : " btn-go"}`}
          disabled={busy}
          onClick={() => void act(() => api.updateSchedule(schedule.id, { enabled: !schedule.enabled }))}
        >
          {schedule.enabled ? t("scheduleDisable") : t("scheduleEnable")}
        </button>
        <button type="button" className="mini-btn" disabled={busy} onClick={() => void act(() => api.runSchedule(schedule.id))}>
          {t("scheduleRunNow")}
        </button>
        {onEdit && (
          <button type="button" className="mini-btn" disabled={busy} onClick={() => onEdit(schedule)}>
            {ntr(lang, "scheduleEdit")}
          </button>
        )}
        <button
          type="button"
          className="mini-btn"
          disabled={busy}
          aria-expanded={historyOpen}
          onClick={() => void toggleHistory()}
        >
          {t("scheduleHistory")}
        </button>
        <button
          type="button"
          className="mini-btn is-destructive"
          disabled={busy}
          onClick={() => void act(() => api.deleteSchedule(schedule.id))}
        >
          {t("delete")}
        </button>
      </div>

      {historyOpen && (
        <ol className="sched-runs" aria-label={t("scheduleHistory")}>
          {runs === null ? (
            <li className="t-idle">{t("loadingDiff")}</li>
          ) : runs.length === 0 ? (
            <li className="t-idle">{t("scheduleNoRuns")}</li>
          ) : (
            runs.slice(0, RUNS_SHOWN).map((run) => (
              <ScheduleRunLine key={run.id} run={run} onOpenSession={onOpenSession} />
            ))
          )}
        </ol>
      )}
    </article>
  );
};

function isoToDatetimeLocal(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Scheduled tasks: the orders sent on their own at a set time, and the form to create one. */
export const SchedulesPanel: React.FC<SchedulesPanelProps> = ({
  goalDefaults,
  schedules,
  projects,
  defaultAgent,
  onChanged,
  onError,
  sessions,
  onOpenSession,
  onOpenPage,
  railProjectId,
  ideas = [],
  prefill = null,
  onClearPrefill,
}) => {
  const t = useT();
  const lang = useLang();
  const [formOpen, setFormOpen] = useState(schedules.length === 0 || Boolean(prefill));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [agentType, setAgentType] = useState<AgentType>(defaultAgent);
  // What the adapters declare, read once: the hint under the agent picker follows them and no name.
  const [agentMatrix, setAgentMatrix] = useState<AgentMatrixEntry[] | null>(null);
  useEffect(() => {
    let active = true;
    api
      .getAgents()
      .then((entries) => {
        if (active) setAgentMatrix(entries);
      })
      .catch(() => {
        // The daemon did not answer: no hint shows, and the form is not held back.
      });
    return () => {
      active = false;
    };
  }, []);
  const [projectChoice, setProjectChoice] = useState<string>(() => initialProjectChoice(projects, railProjectId));
  const [cwd, setCwd] = useState("");
  const [rhythm, setRhythm] = useState<RhythmKind>("daily");
  const [everyMinutes, setEveryMinutes] = useState("60");
  const [time, setTime] = useState("09:00");
  const [onceAt, setOnceAt] = useState("");
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [target, setTarget] = useState<ScheduleTarget>("reuse");
  const [onlyWhenChanged, setOnlyWhenChanged] = useState(false);
  const [goalEnabled, setGoalEnabled] = useState(false);
  const [goalObjective, setGoalObjective] = useState("");
  const [goalDraft, setGoalDraft] = useState(() => goalFields());
  const loadGoal = (goal?: ScheduleRecord["goal"]) => {
    setGoalEnabled(Boolean(goal));
    setGoalObjective(goal?.objective ?? "");
    setGoalDraft(goalFields(goal));
  };
  const [saving, setSaving] = useState(false);
  const [activatingIdeaId, setActivatingIdeaId] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  const loadTimingIntoForm = (timing: ScheduleTiming) => {
    setRhythm(timing.kind);
    if (timing.kind === "every") {
      setEveryMinutes(String(timing.everyMinutes));
    } else if (timing.kind === "daily") {
      setTime(timing.time);
    } else if (timing.kind === "weekly") {
      setTime(timing.time);
      setWeekdays(timing.weekdays.length > 0 ? timing.weekdays : [1, 2, 3, 4, 5]);
    } else if (timing.kind === "once") {
      setOnceAt(isoToDatetimeLocal(timing.at));
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setPrompt("");
    setAgentType(defaultAgent);
    setProjectChoice(initialProjectChoice(projects, railProjectId));
    setCwd("");
    setRhythm("daily");
    setEveryMinutes("60");
    setTime("09:00");
    setOnceAt("");
    setWeekdays([1, 2, 3, 4, 5]);
    setTarget("reuse");
    setOnlyWhenChanged(false);
    loadGoal();
    setInvalid(false);
  };

  const startEditing = (schedule: ScheduleRecord) => {
    setEditingId(schedule.id);
    setName(schedule.title);
    setPrompt(schedule.prompt);
    setAgentType(schedule.agentType);
    if (schedule.projectId && projects.some((p) => p.id === schedule.projectId)) {
      setProjectChoice(schedule.projectId);
      setCwd("");
    } else if (schedule.cwd) {
      setProjectChoice(CUSTOM_FOLDER);
      setCwd(schedule.cwd);
    } else {
      setProjectChoice(NO_PROJECT);
      setCwd("");
    }
    loadTimingIntoForm(schedule.timing);
    setTarget(schedule.target);
    setOnlyWhenChanged(Boolean(schedule.onlyWhenChanged));
    loadGoal(schedule.goal);
    setInvalid(false);
    setFormOpen(true);
  };

  const applyPrefill = (draft: SchedulePrefill) => {
    setEditingId(null);
    setName(draft.title ?? "");
    setPrompt(draft.prompt);
    setAgentType(draft.agentType ?? defaultAgent);
    if (draft.projectId && projects.some((p) => p.id === draft.projectId)) {
      setProjectChoice(draft.projectId);
      setCwd("");
    } else if (draft.cwd) {
      setProjectChoice(CUSTOM_FOLDER);
      setCwd(draft.cwd);
    } else {
      setProjectChoice(NO_PROJECT);
      setCwd("");
    }
    if (draft.timing) {
      loadTimingIntoForm(draft.timing);
    } else {
      setRhythm("daily");
      setTime("09:00");
    }
    setTarget(draft.target ?? "reuse");
    loadGoal();
    setInvalid(false);
    setFormOpen(true);
  };

  useEffect(() => {
    if (!prefill) return;
    applyPrefill(prefill);
    onClearPrefill?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  // The form renders under the task list: when it opens, bring its top into view, without animation.
  useEffect(() => {
    if (formOpen) formRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [formOpen]);

  const agentOptions = useMemo<ConsoleSelectOption[]>(() => scheduleAgentOptions(t), [t]);
  const projectOptions = useMemo<ConsoleSelectOption[]>(
    () => [
      ...projects.map((project) => ({ value: project.id, label: project.name })),
      { value: NO_PROJECT, label: t("scheduleNoProjectOption") },
      { value: CUSTOM_FOLDER, label: t("customDir") },
    ],
    [projects, t]
  );
  const rhythmOptions = useMemo<ConsoleSelectOption[]>(
    () => [
      { value: "daily", label: t("scheduleRhythmDaily") },
      { value: "weekly", label: t("scheduleRhythmWeekly") },
      { value: "every", label: t("scheduleRhythmEvery") },
      { value: "once", label: t("scheduleOnce") },
    ],
    [t]
  );

  const selectedProject =
    projectChoice === CUSTOM_FOLDER || projectChoice === NO_PROJECT
      ? null
      : (projects.find((item) => item.id === projectChoice) ?? null);
  const projectOf = (schedule: ScheduleRecord) =>
    schedule.projectId ? projects.find((item) => item.id === schedule.projectId) : undefined;
  // A task without project or folder runs in the workspace; one whose folder is gone says so.
  const whereOf = (schedule: ScheduleRecord): { text: string; missing: boolean } => {
    const folder = schedule.cwd ?? projectOf(schedule)?.path;
    if (!folder) return { text: t("scheduleWorkspace"), missing: false };
    return { text: projectOf(schedule)?.name ?? folder, missing: schedule.folderMissing === true };
  };

  const toggleWeekday = (day: number) =>
    setWeekdays((current) => (current.includes(day) ? current.filter((item) => item !== day) : [...current, day]));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const timing = timingFromForm(rhythm, { everyMinutes, time, onceAt, weekdays });
    const goal = goalFromForm({ ...goalDraft, enabled: goalEnabled, objective: goalObjective });
    if (!timing || !prompt.trim() || (goalEnabled && !goal) || (projectChoice === CUSTOM_FOLDER && !cwd.trim())) {
      setInvalid(true);
      return;
    }
    setSaving(true);
    setInvalid(false);
    try {
      const input: CreateScheduleInput = {
        title: name.trim() || undefined,
        prompt: prompt.trim(),
        agentType,
        projectId: selectedProject?.id ?? null,
        cwd: projectChoice === CUSTOM_FOLDER ? cwd.trim() : null,
        timing,
        target,
        onlyWhenChanged,
        goal,
      };
      if (editingId) {
        await api.updateSchedule(editingId, input);
        resetForm();
        setFormOpen(false);
      } else {
        await api.createSchedule(input);
        setPrompt("");
        setName("");
        setOnlyWhenChanged(false);
        loadGoal();
      }
      await onChanged();
    } catch (error) {
      onError(error instanceof Error ? error.message : t("scheduleCreateFailed"));
    } finally {
      setSaving(false);
    }
  };

  const activateIdea = async (idea: ScheduleIdea) => {
    setActivatingIdeaId(idea.id);
    try {
      await api.createSchedule({
        title: idea.title,
        prompt: idea.prompt,
        agentType: idea.agentType,
        projectId: idea.projectId ?? null,
        timing: idea.timing,
        target: "reuse",
      });
      await onChanged();
    } catch (error) {
      onError(error instanceof Error ? error.message : t("scheduleCreateFailed"));
    } finally {
      setActivatingIdeaId(null);
    }
  };

  const sourceLabel = (source: ScheduleIdea["source"]): string => {
    if (source === "conversation") return ntr(lang, "scheduleIdeasSourceConversation");
    if (source === "project") return ntr(lang, "scheduleIdeasSourceProject");
    return ntr(lang, "scheduleIdeasSourceCurated");
  };

  return (
    <div className="sched">
      {/* The centre header already names the view: only the toggle sits here. */}
      <div className="sched-head">
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={formOpen}
          onClick={() => {
            if (formOpen) {
              resetForm();
              setFormOpen(false);
            } else {
              setEditingId(null);
              setFormOpen(true);
            }
          }}
        >
          {formOpen ? t("cancel") : t("scheduleNew")}
        </button>
      </div>

      <div className="sched-list" aria-label={t("schedules")}>
        {schedules.length === 0 ? (
          <p className="inspector-empty-note">{t("schedulesEmpty")}</p>
        ) : (
          schedules.map((schedule) => (
            <ScheduleRow
              key={schedule.id}
              schedule={schedule}
              where={whereOf(schedule)}
              onChange={onChanged}
              onError={onError}
              onEdit={startEditing}
              lastSession={sessions?.find((item) => item.id === schedule.lastSessionId)}
              onOpenSession={onOpenSession}
              onOpenPage={onOpenPage}
            />
          ))
        )}
      </div>

      {ideas.length > 0 && (
        <section className="nod-ideas" aria-label={ntr(lang, "scheduleIdeasTitle")}>
          <div className="nod-ideas-head">
            <h3>{ntr(lang, "scheduleIdeasTitle")}</h3>
            <p className="field-hint">{ntr(lang, "scheduleIdeasHint")}</p>
          </div>
          <div className="nod-ideas-grid">
            {ideas.map((idea) => (
              <article key={idea.id} className="nod-idea-card">
                <div className="nod-idea-meta">
                  <span className="nod-chip">{sourceLabel(idea.source)}</span>
                  <span className="nod-idea-runs">
                    {ntr(lang, "scheduleIdeasPerMonth", { n: idea.estimatedMonthlyRuns })}
                    {idea.estimatedMonthlyCostUsd !== null
                      ? ` · ~${formatUsd(idea.estimatedMonthlyCostUsd, lang)}`
                      : ""}
                  </span>
                </div>
                <strong className="nod-idea-title">{idea.title}</strong>
                <p className="nod-idea-desc">{idea.description}</p>
                <div className="nod-idea-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      applyPrefill({
                        title: idea.title,
                        prompt: idea.prompt,
                        agentType: idea.agentType,
                        projectId: idea.projectId ?? null,
                        timing: idea.timing,
                        target: "reuse",
                      })
                    }
                  >
                    {ntr(lang, "scheduleIdeasConfigure")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-go"
                    disabled={activatingIdeaId === idea.id}
                    onClick={() => void activateIdea(idea)}
                  >
                    {ntr(lang, "scheduleIdeasActivate")}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {formOpen && (
        <form
          ref={formRef}
          className="sched-form"
          onSubmit={(event) => void submit(event)}
          aria-label={editingId ? ntr(lang, "scheduleEdit") : t("scheduleNew")}
        >
          <h3>{editingId ? ntr(lang, "scheduleEdit") : t("scheduleNew")}</h3>
          <div className="form-row">
            <label htmlFor="sched-name">{t("scheduleNameLabel")}</label>
            <input
              id="sched-name"
              className="field"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="form-row">
            <label htmlFor="sched-prompt">{t("schedulePromptLabel")}</label>
            <textarea
              id="sched-prompt"
              className="field"
              rows={2}
              value={prompt}
              placeholder={t("schedulePromptPlaceholder")}
              onChange={(event) => setPrompt(event.target.value)}
            />
          </div>
          <div className="form-grid">
            <div className="form-row">
              <label id="sched-agent-label">{t("agent")}</label>
              <ConsoleSelect
                value={agentType}
                options={agentOptions}
                onChange={(value) => setAgentType(value as AgentType)}
                ariaLabelledBy="sched-agent-label"
              />
              {scheduleAgentLacksComputerUse(agentMatrix, agentType) && (
                <p className="field-hint">
                  {t("scheduleAgentNoComputerUse", {
                    agent: agentType === "acp" ? t("acpCustomLabel") : AGENT_LABELS[agentType],
                  })}
                </p>
              )}
            </div>
            <div className="form-row">
              <label id="sched-rhythm-label">{t("scheduleTimingKind")}</label>
              <ConsoleSelect
                value={rhythm}
                options={rhythmOptions}
                onChange={(value) => setRhythm(value as RhythmKind)}
                ariaLabelledBy="sched-rhythm-label"
              />
            </div>
          </div>

          {rhythm === "every" && (
            <div className="form-row">
              <label htmlFor="sched-every">{t("scheduleEveryLabel")}</label>
              <div className="sched-inline">
                <input
                  id="sched-every"
                  className="field"
                  type="number"
                  min={1}
                  value={everyMinutes}
                  onChange={(event) => setEveryMinutes(event.target.value)}
                />
                <span className="field-hint">{t("scheduleMinutesUnit")}</span>
              </div>
            </div>
          )}
          {rhythm === "once" && (
            <div className="form-row">
              <label htmlFor="sched-once">{t("scheduleDateLabel")}</label>
              <input
                id="sched-once"
                className="field"
                type="datetime-local"
                value={onceAt}
                onChange={(event) => setOnceAt(event.target.value)}
              />
            </div>
          )}
          {(rhythm === "daily" || rhythm === "weekly") && (
            <div className="form-row">
              <label htmlFor="sched-time">{t("scheduleTimeLabel")}</label>
              <input
                id="sched-time"
                className="field"
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
              />
            </div>
          )}
          {rhythm === "weekly" && (
            <div className="form-row">
              <span className="sched-label">{t("scheduleWeekdays")}</span>
              <div className="seg" role="group" aria-label={t("scheduleWeekdays")}>
                {WEEKDAYS.map((day) => (
                  <button
                    key={day}
                    type="button"
                    className={`seg-btn ${weekdays.includes(day) ? "is-on" : ""}`}
                    aria-pressed={weekdays.includes(day)}
                    onClick={() => toggleWeekday(day)}
                  >
                    {shortWeekday(day, lang)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="form-grid">
            <div className="form-row">
              <label id="sched-project-label">{t("project")}</label>
              <ConsoleSelect
                value={projectChoice}
                options={projectOptions}
                onChange={setProjectChoice}
                ariaLabelledBy="sched-project-label"
              />
            </div>
            {projectChoice === CUSTOM_FOLDER && (
              <div className="form-row">
                <label htmlFor="sched-cwd">{t("workingDirectory")}</label>
                <input
                  id="sched-cwd"
                  className="field"
                  type="text"
                  value={cwd}
                  placeholder={t("projectPath")}
                  onChange={(event) => setCwd(event.target.value)}
                />
              </div>
            )}
          </div>

          <div className="form-row">
            <span className="sched-label">{t("scheduleTargetLabel")}</span>
            <div className="seg" role="group" aria-label={t("scheduleTargetLabel")}>
              <button
                type="button"
                className={`seg-btn ${target === "reuse" ? "is-on" : ""}`}
                aria-pressed={target === "reuse"}
                onClick={() => setTarget("reuse")}
              >
                {t("scheduleTargetReuse")}
              </button>
              <button
                type="button"
                className={`seg-btn ${target === "new" ? "is-on" : ""}`}
                aria-pressed={target === "new"}
                onClick={() => setTarget("new")}
              >
                {t("scheduleTargetNew")}
              </button>
            </div>
          </div>

          <div className="form-row">
            <label className="sched-check-row" htmlFor="sched-only-changed">
              <input
                id="sched-only-changed"
                type="checkbox"
                checked={onlyWhenChanged}
                onChange={(event) => setOnlyWhenChanged(event.target.checked)}
              />
              <span>{ntr(lang, "scheduleOnlyWhenChanged")}</span>
            </label>
            <p className="field-hint">{ntr(lang, "scheduleOnlyWhenChangedHint")}</p>
          </div>

          <div className="form-row">
            <label className="sched-check-row">
              <input type="checkbox" checked={goalEnabled} onChange={(event) => setGoalEnabled(event.currentTarget.checked)} />
              <span>{t("schedGoalToggle")}</span>
            </label>
            {goalEnabled && (
              <>
                <label className="form-row">
                  <span>{t("schedGoalObjective")}</span>
                  <textarea className="field" rows={3} value={goalObjective} required onChange={(event) => setGoalObjective(event.currentTarget.value)} />
                </label>
                <GoalFields fields={goalDraft} defaults={goalDefaults} onChange={setGoalDraft} />
              </>
            )}
          </div>

          {invalid && (
            <p className="notice notice-err" role="alert">
              {t("scheduleInvalid")}
            </p>
          )}

          <div className="sched-form-actions">
            {editingId && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  resetForm();
                  setFormOpen(false);
                }}
              >
                {t("cancel")}
              </button>
            )}
            <button type="submit" className="btn btn-go" disabled={saving}>
              {saving ? t("saving") : editingId ? ntr(lang, "scheduleEditSave") : t("scheduleCreate")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
