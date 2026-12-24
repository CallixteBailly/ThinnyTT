import { useId, useState } from "react";
import {
  HOOK_EVENTS, type AgentType, type CommandInput, type CommandRecord,
  type HookAction, type HookEventName, type HookInput, type HookRecord, type ProjectRecord,
} from "@thinnytt/shared";
import { useT } from "../../i18n";
import type { SettingsStringKey } from "../../settingsStrings";
import { ConsoleSelect, type ConsoleSelectOption } from "../ConsoleSelect";
import { AGENT_TYPES, agentLabel, useStr } from "./primitives";

export const HOOK_EVENT_LABELS: Record<HookEventName, SettingsStringKey> = {
  "session.started": "hookEventSessionStarted",
  "session.waiting": "hookEventSessionWaiting",
  "session.completed": "hookEventSessionCompleted",
  "session.failed": "hookEventSessionFailed",
  "session.silent": "hookEventSessionSilent",
  "schedule.missed": "hookEventScheduleMissed",
  "schedule.done": "hookEventScheduleDone",
  "subagent.done": "hookEventSubagentDone",
};

export const HOOK_ACTION_LABELS: Record<HookAction["kind"], SettingsStringKey> = {
  notify: "hookActionNotify", order: "hookActionOrder", command: "hookActionCommand", note: "hookActionNote",
};

export interface AutomationChoices {
  projects: readonly ProjectRecord[];
  specialists: ReadonlyArray<{ id: string; name: string }>;
}

function Choices({ label, value, options, onChange, disabled }: {
  label: string;
  value: string;
  options: readonly ConsoleSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return <div className="automation-field">
    <span id={id}>{label}</span>
    <ConsoleSelect value={value} options={options} onChange={onChange} ariaLabelledBy={id} disabled={disabled} />
  </div>;
}

interface Target {
  projectId?: string | null;
  agentType?: AgentType | null;
  specialistId?: string | null;
}

function TargetChoices({ choices, target, onChange, prefix, disabled }: {
  choices: AutomationChoices;
  target: Target;
  onChange: (value: Target) => void;
  prefix: "hook" | "command" | "order";
  disabled?: boolean;
}) {
  const s = useStr();
  const t = useT();
  const hookCondition = prefix === "hook";
  const projectLabel = s(prefix === "command" ? "commandFieldProject" : "hookFieldProject");
  const agentTitle = s(prefix === "command" ? "commandFieldAgent" : "hookFieldAgent");
  const specialistLabel = s(prefix === "command" ? "commandFieldSpecialist" : "hookSpecialist");
  return <>
    <Choices label={projectLabel} value={target.projectId ?? ""} disabled={disabled}
      options={[{ value: "", label: projectLabel }, ...choices.projects.map(({ id, name }) => ({ value: id, label: name }))]}
      onChange={(value) => onChange({ ...target, projectId: value || null })} />
    <Choices label={agentTitle} value={target.agentType ?? ""} disabled={disabled}
      options={[{ value: "", label: agentTitle }, ...AGENT_TYPES.map((type) => ({ value: type, label: agentLabel(type, t) }))]}
      onChange={(value) => onChange({ ...target, agentType: (value || null) as AgentType | null })} />
    {prefix === "command" && <p className="set-note">{s("commandAgentHint")}</p>}
    {!hookCondition && <Choices label={specialistLabel} value={target.specialistId ?? ""} disabled={disabled}
      options={[{ value: "", label: specialistLabel }, ...choices.specialists.map(({ id, name }) => ({ value: id, label: name }))]}
      onChange={(value) => onChange({ ...target, specialistId: value || null })} />}
  </>;
}

export function hookActionText(action: HookAction): string {
  if (action.kind === "order") return action.order;
  if (action.kind === "command") return action.command;
  return action.text;
}

export function HookReview({ draft, choices, busy, onBack, onConfirm }: {
  draft: HookInput;
  choices: AutomationChoices;
  busy: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const s = useStr();
  const conditions = draft.conditions;
  const action = draft.action;
  const t = useT();
  const projectName = (id: string) => choices.projects.find((project) => project.id === id)?.name ?? id;
  const specialistName = (id: string) => choices.specialists.find((specialist) => specialist.id === id)?.name ?? id;
  return <section className="automation-editor" aria-label={s("hookReview")}>
    <strong>{s("hookReview")}</strong>
    <p>{s("hookReviewNote")}</p>
    <dl className="automation-review">
      <dt>{s("hookFieldEvent")}</dt><dd>{s(HOOK_EVENT_LABELS[draft.event])}</dd>
      {conditions?.projectId && <><dt>{s("hookFieldProject")}</dt><dd>{projectName(conditions.projectId)}</dd></>}
      {conditions?.agentType && <><dt>{s("hookFieldAgent")}</dt><dd>{agentLabel(conditions.agentType, t)}</dd></>}
      {conditions?.summaryContains && <><dt>{s("hookFieldSummary")}</dt><dd>{conditions.summaryContains}</dd></>}
      <dt>{s("hookFieldAction")}</dt><dd>{s(HOOK_ACTION_LABELS[action.kind])}</dd>
      {action.kind === "order" && <>
        <dt>{s("hookOrderTarget")}</dt>
        <dd>{s(action.target === "same" ? "hookOrderSame" : "hookOrderNew")}</dd>
        {action.target === "new" && <>
          {action.projectId && <><dt>{s("hookFieldProject")}</dt><dd>{projectName(action.projectId)}</dd></>}
          {action.agentType && <><dt>{s("hookFieldAgent")}</dt><dd>{agentLabel(action.agentType, t)}</dd></>}
          {action.specialistId && <><dt>{s("hookSpecialist")}</dt><dd>{specialistName(action.specialistId)}</dd></>}
        </>}
      </>}
    </dl>
    <pre className="automation-exact"><code className="is-code">{hookActionText(action)}</code></pre>
    <div className="automation-actions">
      <button type="button" className="mini-btn" disabled={busy} onClick={onBack}>{s("hookReviewBack")}</button>
      <button type="button" className="mini-btn" disabled={busy} onClick={onConfirm}>{s("hookConfirm")}</button>
    </div>
  </section>;
}

export function HookEditor({ item, choices, busy, onSave, onCancel }: {
  item?: HookRecord;
  choices: AutomationChoices;
  busy: boolean;
  onSave: (draft: HookInput) => void;
  onCancel: () => void;
}) {
  const s = useStr();
  const [name, setName] = useState(item?.name ?? "");
  const [event, setEvent] = useState<HookEventName>(item?.event ?? "session.completed");
  const [enabled, setEnabled] = useState(item?.enabled ?? true);
  const [conditions, setConditions] = useState(item?.conditions ?? {});
  const [kind, setKind] = useState<HookAction["kind"]>(item?.action.kind ?? "notify");
  const [text, setText] = useState(item ? hookActionText(item.action) : "");
  const [where, setWhere] = useState<"same" | "new">(item?.action.kind === "order" ? item.action.target : "same");
  const [target, setTarget] = useState<Target>(item?.action.kind === "order" ? item.action : {});
  const [pending, setPending] = useState<HookInput | null>(null);

  if (pending) return <HookReview draft={pending} choices={choices} busy={busy} onBack={() => setPending(null)} onConfirm={() => onSave(pending)} />;

  const maxText = kind === "command" ? 400 : kind === "order" ? 4000 : 2000;
  const valid = Boolean(name.trim() && text.trim()) && text.trim().length <= maxText;
  return <form className="automation-editor" onSubmit={(submission) => {
    submission.preventDefault();
    if (busy || !valid) return;
    let action: HookAction;
    if (kind === "command") action = { kind, command: text.trim() };
    else if (kind === "order") action = {
      kind, target: where, order: text.trim(),
      ...(where === "new" && { projectId: target.projectId, agentType: target.agentType, specialistId: target.specialistId }),
    };
    else action = { kind, text: text.trim() };
    const draft: HookInput = { name: name.trim(), event, enabled, conditions, action };
    if (kind === "command" || kind === "order") setPending(draft);
    else onSave(draft);
  }}>
    <label className="automation-field">{s("hookFieldName")}
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required disabled={busy} />
    </label>
    <Choices label={s("hookFieldEvent")} value={event} disabled={busy}
      options={HOOK_EVENTS.map((value) => ({ value, label: s(HOOK_EVENT_LABELS[value]) }))}
      onChange={(value) => setEvent(value as HookEventName)} />
    <TargetChoices choices={choices} target={conditions} onChange={(next) => setConditions({ ...conditions, ...next })} prefix="hook" disabled={busy} />
    <label className="automation-field">{s("hookFieldSummary")}
      <input maxLength={200} value={conditions.summaryContains ?? ""}
        onChange={(e) => setConditions({ ...conditions, summaryContains: e.target.value })} disabled={busy} />
    </label>
    <Choices label={s("hookFieldAction")} value={kind} disabled={busy}
      options={Object.entries(HOOK_ACTION_LABELS).map(([value, key]) => ({ value, label: s(key) }))}
      onChange={(value) => { setKind(value as HookAction["kind"]); setText(""); }} />
    {kind === "order" && <>
      <Choices label={s("hookOrderTarget")} value={where} disabled={busy}
        options={[{ value: "same", label: s("hookOrderSame") }, { value: "new", label: s("hookOrderNew") }]}
        onChange={(value) => setWhere(value === "new" ? "new" : "same")} />
      {where === "new" && <TargetChoices choices={choices} target={target} onChange={setTarget} prefix="order" disabled={busy} />}
      <p className="set-note">{s("hookOrderDepthNote")}</p>
    </>}
    {kind === "command" ? <label className="automation-field">{s("hookCommandText")}
      <input className="is-code" maxLength={maxText} value={text} onChange={(e) => setText(e.target.value)} required disabled={busy} />
    </label> : <label className="automation-field">{s(kind === "order" ? "hookOrderText" : "hookActionText")}
      <textarea rows={3} maxLength={maxText} value={text} onChange={(e) => setText(e.target.value)} required disabled={busy} />
    </label>}
    <label><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={busy} /> {s("hookSwitch")}</label>
    <div className="automation-actions">
      <button type="button" className="mini-btn" onClick={onCancel} disabled={busy}>{s("automationCancel")}</button>
      <button type="submit" className="mini-btn" disabled={busy || !valid}>{s(kind === "command" || kind === "order" ? "hookReview" : "automationSave")}</button>
    </div>
  </form>;
}

export function CommandEditor({ item, choices, busy, onSave, onCancel }: {
  item?: CommandRecord;
  choices: AutomationChoices;
  busy: boolean;
  onSave: (draft: CommandInput) => void;
  onCancel: () => void;
}) {
  const s = useStr();
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [template, setTemplate] = useState(item?.template ?? "");
  const [target, setTarget] = useState<Target>({ projectId: item?.projectId, agentType: item?.agentType, specialistId: item?.specialistId });
  const cleanName = name.trim().replace(/^\//, "").toLowerCase();
  const valid = /^[a-z][a-z0-9-]{0,31}$/.test(cleanName) && Boolean(template.trim());
  return <form className="automation-editor" onSubmit={(submission) => {
    submission.preventDefault();
    if (!busy && valid) onSave({ ...target, name: cleanName, description: description.trim(), template: template.trim() });
  }}>
    <label className="automation-field">{s("commandFieldName")}
      <input required placeholder="review-notes" className="is-code" maxLength={33} value={name}
        onChange={(e) => setName(e.target.value)} readOnly={Boolean(item)} disabled={busy} />
    </label>
    <label className="automation-field">{s("commandFieldDescription")}
      <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} />
    </label>
    <label className="automation-field">{s("commandFieldTemplate")}
      <textarea className="is-code" required rows={6} maxLength={4000} value={template} onChange={(e) => setTemplate(e.target.value)} disabled={busy} />
    </label>
    <p className="set-note">{s("commandTemplateNote")}</p>
    <TargetChoices choices={choices} target={target} onChange={setTarget} prefix="command" disabled={busy} />
    <div className="automation-actions">
      <button type="button" className="mini-btn" onClick={onCancel} disabled={busy}>{s("automationCancel")}</button>
      <button type="submit" className="mini-btn" disabled={busy || !valid}>{s("automationSave")}</button>
    </div>
  </form>;
}
