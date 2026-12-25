import React, { useEffect, useState } from "react";
import { ASSISTANT_NAME_MAX_LENGTH, DEFAULT_ASSISTANT_NAME, type AssistantMemoryPayload } from "@thinnytt/shared";
import { api } from "../../api";
import { useT } from "../../i18n";
import { AssistantMemorySection } from "../AssistantMemorySection";
import { AssistantRulesGroup } from "./AssistantRulesGroup";
import { SettingGroup, SettingRow, SwitchRow, TextField, useDraft, useSettings, useStr } from "./primitives";
import type { SettingsStringKey } from "../../settingsStrings";

/** The two ways the four short questions are judged, in the order of the control (D15). */
const DECIDER_MODE_OPTIONS: ReadonlyArray<{ mode: "model" | "local"; labelKey: SettingsStringKey }> = [
  { mode: "model", labelKey: "deciderModeModel" },
  { mode: "local", labelKey: "deciderModeLocal" },
];

const RETRIES_MAX = 5;

/**
 * The page Assistant: its name, how it behaves, the instructions it always follows, and what it
 * remembers. Its model and its key sit in Fournisseurs, with the keys of the other providers.
 */
export const AssistantPane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change } = useSettings();
  // What the daemon keeps; null until it answered.
  const [memory, setMemory] = useState<AssistantMemoryPayload | null>(null);
  // The decider answers the four short questions with the model first, or offline only (D15).
  const deciderMode = settings.deciderMode ?? "model";

  useEffect(() => {
    let active = true;
    void api.getAssistantMemory().then(
      (res) => {
        if (active) setMemory(res);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  const readMemory = async () => {
    setMemory(await api.getAssistantMemory());
  };

  const retries = useDraft(String(settings.assistantMaxRetries ?? 0), (next) =>
    change({ assistantMaxRetries: Math.max(0, Math.min(RETRIES_MAX, Number(next) || 0)) }),
  );

  return (
    <div className="settings-column">
      <SettingGroup title={s("groupIdentity")}>
        <TextField
          id="set-assistant-name"
          label={t("assistantName")}
          description={t("assistantNameHint")}
          value={settings.assistantName ?? DEFAULT_ASSISTANT_NAME}
          maxLength={ASSISTANT_NAME_MAX_LENGTH}
          onCommit={(next) => change({ assistantName: next.trim() || DEFAULT_ASSISTANT_NAME })}
        />
      </SettingGroup>

      <SettingGroup title={s("groupBehaviour")}>
        <SwitchRow
          id="set-assistant-autonomous"
          label={t("autonomousMode")}
          description={s("autonomousDesc")}
          checked={settings.assistantAutonomousEnabled}
          onChange={(enabled) => void change({ assistantAutonomousEnabled: enabled })}
        />
        <SettingRow label={s("deciderModeLabel")} description={s("deciderModeDesc")}>
          <div className="seg" role="group" aria-label={s("deciderModeLabel")}>
            {DECIDER_MODE_OPTIONS.map((option) => (
              <button
                key={option.mode}
                type="button"
                className={`seg-btn${deciderMode === option.mode ? " is-on" : ""}`}
                aria-pressed={deciderMode === option.mode}
                onClick={() => void change({ deciderMode: option.mode })}
              >
                {s(option.labelKey)}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow label={t("maxRetries")} htmlFor="set-retries" description={s("retriesDesc")}>
          <input
            id="set-retries"
            className="field set-number"
            type="number"
            min={0}
            max={RETRIES_MAX}
            value={retries.value}
            onChange={retries.onChange}
            onBlur={retries.onBlur}
            onKeyDown={retries.onKeyDown}
          />
        </SettingRow>
      </SettingGroup>

      <AssistantRulesGroup />

      <AssistantMemorySection
        memory={memory}
        enabled={settings.assistantMemory ?? true}
        onToggle={(enabled) => void change({ assistantMemory: enabled })}
        onAdd={async (text) => {
          await api.addAssistantFact(text);
          await readMemory();
        }}
        onForget={async (id) => {
          await api.deleteAssistantFact(id);
          await readMemory();
        }}
        onForgetAll={async () => {
          await api.clearAssistantFacts();
          await readMemory();
        }}
        onForgetConversation={async () => {
          await api.forgetAssistantConversation();
          await readMemory();
        }}
      />
    </div>
  );
};
