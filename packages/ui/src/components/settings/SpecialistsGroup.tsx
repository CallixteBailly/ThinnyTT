import React, { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  AGENT_TIERS,
  TIER_MODELS,
  type AgentTier,
  type AgentType,
  type SpecialistAgent,
  type SpecialistsOverview,
} from "@thinnytt/shared";
import { api } from "../../api";
import { AGENT_LABELS, useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { type SettingsStringKey } from "../../settingsStrings";
import { ConsoleSelect, type ConsoleSelectOption } from "../ConsoleSelect";
import { SpecialistForm, type SpecialistInput } from "../report/SpecialistForm";
import {
  SettingGroup,
  SettingNote,
  SettingRow,
  SwitchRow,
  useSettings,
  useStr,
} from "./primitives";

/**
 * The group Specialists of the tab Agents: the two switches that hand the orders to specialists
 * and let their specialty choose the model, then the list of the specialists the orders have
 * written. The list lets the owner change the tier or the model of a specialist, forget it, or
 * wake it back, and the shared form writes one by hand, new or changed.
 *
 * The group reads its list from the daemon itself, again while the tab is shown. A list given in
 * place of that reading shows as it is: the first paint of a page, or of a test.
 */

type SpecialistPatch = Parameters<typeof api.updateSpecialist>[1];

/** The tools whose models the list offers, in the order of the console. */
const MODEL_TOOLS: readonly AgentType[] = ["claude", "zcode", "hermes"];

/** What is offered before the daemon answered: the choice by tier alone. */
const NO_MODELS: SpecialistsOverview["models"] = { claude: [], zcode: [], hermes: [], acp: [], codex: [], thinny: [] };

/** Forgotten specialists shown at the end of the list: the others are counted. */
const FORGOTTEN_SHOWN = 5;

/** How often the list is read again while the tab is shown: a specialist appears as orders come. */
const REFRESH_MS = 15000;

const TIER_KEYS = { fast: "tierFast", balanced: "tierBalanced", powerful: "tierPowerful" } as const;
const STATE_KEYS = {
  standby: "specialistStateStandby",
  working: "specialistStateWorking",
  retired: "specialistStateRetired",
} as const;

function isTier(value: string): value is AgentTier {
  return (AGENT_TIERS as readonly string[]).includes(value);
}

/** The tiers, each with the model it gives to each tool: the tool decides the model. */
function tierOptions(s: (key: SettingsStringKey) => string): ConsoleSelectOption[] {
  return AGENT_TIERS.map((tier) => ({
    value: tier,
    label: s(TIER_KEYS[tier]),
    hint: MODEL_TOOLS.map((tool) => `${AGENT_LABELS[tool]} ${TIER_MODELS[tool][tier]}`).join(", "),
  }));
}

/** The models of every tool, each followed by the name of the tools that take it. */
export function modelOptions(models: SpecialistsOverview["models"]): ConsoleSelectOption[] {
  const options: ConsoleSelectOption[] = [];
  for (const tool of MODEL_TOOLS) {
    for (const model of models[tool] ?? []) {
      const known = options.find((option) => option.value === model);
      if (known) known.hint = `${known.hint}, ${AGENT_LABELS[tool]}`;
      else options.push({ value: model, label: model, hint: AGENT_LABELS[tool] });
    }
  }
  return options;
}

/** The one used lately comes first. One never used keeps the order it was written in. */
function byRecent(a: SpecialistAgent, b: SpecialistAgent): number {
  const aMs = a.lastRunAt ? Date.parse(a.lastRunAt) : 0;
  const bMs = b.lastRunAt ? Date.parse(b.lastRunAt) : 0;
  if (aMs !== bMs) return bMs - aMs;
  return Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

const SpecialistItem: React.FC<{
  item: SpecialistAgent;
  models: readonly ConsoleSelectOption[];
  onPatch: (id: string, patch: SpecialistPatch) => void;
  onEdit: (item: SpecialistAgent) => void;
  onMakeSubagent?: (id: string) => void;
}> = ({ item, models, onPatch, onEdit, onMakeSubagent }) => {
  const s = useStr();
  const t = useT();
  const lang = useLang();
  const tierCaptionId = useId();
  const modelCaptionId = useId();
  const forgotten = item.state === "retired";
  const facts = [
    item.skills.length > 0 && s("specialistSkills", { count: item.skills.length }),
    s("specialistOrders", { count: item.runs }),
    item.failures > 0 && s("specialistFailures", { count: item.failures }),
    s("specialistLastRun", {
      when: item.lastRunAt ? formatRelativeTime(item.lastRunAt, lang) : s("specialistNever"),
    }),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={`spec-item${forgotten ? " is-forgotten" : ""}`}>
      <SettingRow label={item.name} description={item.domain} note={facts}>
        <span className={item.state === "working" ? "t-running" : "t-idle"}>{s(STATE_KEYS[item.state])}</span>
        <button type="button" className="mini-btn" onClick={() => onEdit(item)}>
          {t("actionEdit")}
        </button>
        <button type="button" className="mini-btn" onClick={() => onPatch(item.id, { retired: !forgotten })}>
          {s(forgotten ? "specialistWake" : "specialistForget")}
        </button>
        {onMakeSubagent && <button type="button" className="mini-btn" onClick={() => onMakeSubagent(item.id)}>
          {s("subagentFromSpecialist")}
        </button>}
      </SettingRow>
      {!forgotten && (
        <div className="spec-controls">
          <div className="spec-field">
            <span id={tierCaptionId} className="spec-caption">
              {s("specialistTier")}
            </span>
            <ConsoleSelect
              value={item.tier}
              options={tierOptions(s)}
              onChange={(value) => {
                if (isTier(value)) onPatch(item.id, { tier: value });
              }}
              ariaLabelledBy={tierCaptionId}
            />
          </div>
          <div className="spec-field">
            <span id={modelCaptionId} className="spec-caption">
              {s("specialistModel")}
            </span>
            <ConsoleSelect
              value={item.model}
              options={models}
              onChange={(value) => onPatch(item.id, { model: value })}
              ariaLabelledBy={modelCaptionId}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export const SpecialistsGroup: React.FC<{
  overview?: SpecialistsOverview | null;
  onSubagentCreated?: () => void;
}> = ({ overview: given, onSubagentCreated }) => {
  const s = useStr();
  const t = useT();
  const { settings, change } = useSettings();
  const owns = given === undefined;
  const [read, setRead] = useState<SpecialistsOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<SpecialistAgent | "new" | null>(null);
  const [subagentStatus, setSubagentStatus] = useState<"saving" | "made" | "failed" | null>(null);
  const makeSubagent = async (id: string) => {
    if (subagentStatus === "saving") return;
    setSubagentStatus("saving");
    try {
      await api.createSubagent({ specialistId: id });
      setSubagentStatus("made");
      onSubagentCreated?.();
    } catch {
      setSubagentStatus("failed");
    }
  };

  const [saving, setSaving] = useState(false);
  const [formFailure, setFormFailure] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      setRead(await api.getSpecialists());
      setFailed(false);
    } catch {
      // The list says so under the switches; the next reading may answer.
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!owns) return;
    void load();
    const timer = setInterval(() => {
      const pane = listRef.current?.closest<HTMLElement>(".settings-pane");
      if (pane && !pane.hidden && document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [owns, load]);

  const patch = async (id: string, body: SpecialistPatch) => {
    try {
      const { specialist } = await api.updateSpecialist(id, body);
      setRead((current) =>
        current && {
          ...current,
          specialists: current.specialists.map((item) => (item.id === id ? specialist : item)),
        },
      );
    } catch {
      // Refused: the specialist keeps on screen what the daemon kept.
    }
  };

  /** Writes the form back: a new specialist is created, a known one is patched with what it is. */
  const saveForm = async (target: SpecialistAgent | "new", input: SpecialistInput) => {
    setFormFailure(null);
    setSaving(true);
    try {
      const { specialist } =
        target === "new" ? await api.createSpecialist(input) : await api.updateSpecialist(target.id, input);
      setRead((current) => {
        if (!current) return current;
        return {
          ...current,
          specialists:
            target === "new"
              ? [...current.specialists, specialist]
              : current.specialists.map((item) => (item.id === target.id ? specialist : item)),
        };
      });
      setEditing(null);
    } catch (err) {
      // The daemon says in its own words why it refused; a rejection that is not an Error says the save failed.
      setFormFailure(err instanceof Error ? err.message : t("skillsSaveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const overview = owns ? read : given;
  const all = overview?.specialists ?? [];
  const live = all.filter((item) => item.state !== "retired").sort(byRecent);
  const forgotten = all.filter((item) => item.state === "retired").sort(byRecent);
  const moreForgotten = forgotten.length - FORGOTTEN_SHOWN;
  const models = [{ value: "", label: s("specialistModelAuto") }, ...modelOptions(overview?.models ?? NO_MODELS)];

  let list: ReactNode;
  if (!overview) list = <SettingNote>{s(failed ? "specialistsUnavailable" : "reading")}</SettingNote>;
  else if (all.length === 0) list = <SettingNote>{s("specialistsEmpty")}</SettingNote>;
  else
    list = [...live, ...forgotten.slice(0, FORGOTTEN_SHOWN)].map((item) => (
      <SpecialistItem key={item.id} item={item} models={models} onPatch={patch} onEdit={setEditing}
        onMakeSubagent={onSubagentCreated ? (id) => void makeSubagent(id) : undefined} />
    ));

  return (
    <SettingGroup title={s("groupSpecialists")} hint={s("specialistsHint")}>
      <SwitchRow
        id="set-specialist-agents"
        label={s("specialistAgentsLabel")}
        description={s("specialistAgentsDesc")}
        checked={settings.specialistAgents !== false}
        onChange={(checked) => void change({ specialistAgents: checked })}
      />
      <SwitchRow
        id="set-specialist-model"
        label={s("specialistModelLabel")}
        description={s("specialistModelDesc")}
        checked={settings.specialistModelChoice !== false}
        disabled={settings.specialistAgents === false}
        onChange={(checked) => void change({ specialistModelChoice: checked })}
      />
      {subagentStatus === "made" && <p className="set-note" role="status">{s("subagentMade")}</p>}
      {subagentStatus === "failed" && <p className="set-note t-error" role="alert">{s("subagentCreateFailed")}</p>}
      <div ref={listRef} className="spec-list">
        {list}
        {moreForgotten > 0 && (
          <p className="set-note spec-more">{s("specialistMoreForgotten", { count: moreForgotten })}</p>
        )}
      </div>
      {editing ? (
        <>
          {formFailure ? <p className="set-note t-error">{formFailure}</p> : null}
          <SpecialistForm
            key={editing === "new" ? "new" : editing.id}
            specialist={editing === "new" ? undefined : editing}
            saving={saving}
            onSave={(input) => void saveForm(editing, input)}
            onCancel={() => setEditing(null)}
          />
        </>
      ) : null}
      <div className="kcard-actions">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setFormFailure(null);
            setEditing("new");
          }}
        >
          {t("specialistNew")}
        </button>
      </div>
    </SettingGroup>
  );
};
