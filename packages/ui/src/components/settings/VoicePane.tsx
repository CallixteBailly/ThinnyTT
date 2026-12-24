import React, { useEffect, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_ASSISTANT_NAME,
  LOCAL_COMMAND_GROUPS,
  QWEN_SPEAKERS,
  TTS_DESIGN_EXAMPLES,
  TTS_MODELS,
  TTS_SAMPLE_TEXT,
  gigabytes,
  parseTtsVoice,
  ttsVoiceValue,
  type ResolvedLanguage,
  type TtsDesignedVoice,
  type TtsStatus,
  type VoiceClockName,
  type VoiceLatencyGroupName,
  type VoiceLatencyReport,
} from "@thinnytt/shared";
import { useLang, useT } from "../../i18n";
import { api } from "../../api";
import { IconChevron } from "../Icons";
import {
  playTtsAudioViaShellOrBrowser,
  speakSampleViaShellOrBrowser,
  ttsDraftAudioPath,
  ttsFailureKey,
  ttsVoiceSamplePath,
} from "../../tts-client";
import type { SettingsStringKey } from "../../settingsStrings";
import {
  VOICE_MODE_OPTIONS,
  SettingBlock,
  SettingGroup,
  SettingItem,
  SettingList,
  SettingNote,
  SettingRow,
  SettingValue,
  SwitchRow,
  TextField,
  useSettings,
  useStr,
} from "./primitives";
import { useTtsStatus } from "./useTtsStatus";

/**
 * The tab Voix: how the assistant listens and how it speaks. When the voice mode is Qwen3-TTS,
 * the tab also shows the engine (installed, installing, ready or in error), the voice and its
 * style, the studio that creates a voice from a description, and the voices kept so far.
 */

/** The title of each group of spoken phrases, by the id of a row of LOCAL_COMMAND_GROUPS. */
const SHORTCUT_GROUP_KEYS: Record<string, SettingsStringKey> = {
  scroll: "voiceShortcutsGroup_scroll",
  tabs: "voiceShortcutsGroup_tabs",
  navigation: "voiceShortcutsGroup_navigation",
  zoom: "voiceShortcutsGroup_zoom",
  apps: "voiceShortcutsGroup_apps",
  text: "voiceShortcutsGroup_text",
  keys: "voiceShortcutsGroup_keys",
  pointer: "voiceShortcutsGroup_pointer",
  mac: "voiceShortcutsGroup_mac",
};

/** The voices the select of the tab offers: the nine presets, then the kept ones, each with its hint. */
function voiceOptions(
  status: TtsStatus,
  current: string,
  s: (key: SettingsStringKey, vars?: Record<string, string | number>) => string,
): Array<{ value: string; label: string; hint?: string }> {
  const options: Array<{ value: string; label: string; hint?: string }> = [
    ...QWEN_SPEAKERS.map((speaker) => ({
      value: ttsVoiceValue({ kind: "preset", speaker: speaker.id }),
      label: speaker.name,
      hint: s("ttsVoicePresetHint"),
    })),
    ...status.voices.map((voice) => ({
      value: ttsVoiceValue({ kind: "designed", voiceId: voice.id }),
      label: voice.name,
      hint: s("ttsVoiceMineHint"),
    })),
  ];
  // A kept voice the daemon no longer knows must still show as the value it carries.
  if (options.every((option) => option.value !== current)) {
    options.push({ value: current, label: current });
  }
  return options;
}

/** The tab Voix: reads the state of the engine when it opens, then draws the rows from it. */
export const VoicePane: React.FC = () => {
  const { status, reload } = useTtsStatus();
  return <VoicePaneBody status={status} reload={reload} />;
};

/** The rows of the tab Voix, with the state of the engine given from outside. */
export const VoicePaneBody: React.FC<{
  status: TtsStatus | null;
  reload: () => Promise<TtsStatus>;
}> = ({ status, reload }) => {
  const t = useT();
  const s = useStr();
  const lang = useLang();
  const { settings, change } = useSettings();
  const alwaysOn = settings.alwaysOnMicrophone;
  const name = (settings.assistantName ?? DEFAULT_ASSISTANT_NAME).trim() || DEFAULT_ASSISTANT_NAME;

  // The language the voice speaks its samples and its attempts in: the one the settings resolve to.
  const speechLang: ResolvedLanguage = settings.language === "en" ? "en" : "fr";

  // The studio: one attempt at a voice made from a description, at a time.
  const [phase, setPhase] = useState<"idle" | "working" | "ready">("idle");
  const [draft, setDraft] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // The voice whose delete button waits for its second click.
  const [armedId, setArmedId] = useState<string | null>(null);

  // A refusal the daemon codes is said in the words of the interface; the others keep its sentence.
  const failure = (error: unknown): string => {
    const key = ttsFailureKey(error);
    if (key) return s(key);
    return error instanceof Error && error.message ? error.message : String(error);
  };

  const tryDesign = async () => {
    const text = description.trim();
    if (!text || busy) return;
    setBusy(true);
    setNotice(null);
    setPhase("working");
    try {
      const made = await api.designTtsVoice(text, speechLang);
      const path = ttsDraftAudioPath(made.draft);
      if (path) await playTtsAudioViaShellOrBrowser(path);
      setDraft(made.draft);
      setPhase("ready");
    } catch (error) {
      setPhase("idle");
      setNotice(s("ttsDesignFailed", { detail: failure(error) }));
    } finally {
      setBusy(false);
    }
  };

  // One keep at a time: the daemon consumes the draft at the first success, so a second call
  // would answer draft_missing and overwrite the notice. The ref sees the truth at once, even
  // between the two clicks of a double click, before any state has been drawn again.
  const keepInFlight = useRef(false);

  // Answers true when the voice is kept: the studio keeps the name typed when it is not.
  const keepVoice = async (voiceName: string): Promise<boolean> => {
    if (!draft || keepInFlight.current) return false;
    keepInFlight.current = true;
    try {
      await api.keepTtsVoice(voiceName, draft);
      await reload();
      setNotice(s("ttsKeepDone", { name: voiceName }));
      setPhase("idle");
      setDraft(null);
      return true;
    } catch (error) {
      setNotice(failure(error));
      return false;
    } finally {
      keepInFlight.current = false;
    }
  };

  const listenKept = (id: string) => {
    const path = ttsVoiceSamplePath(id);
    if (path) void playTtsAudioViaShellOrBrowser(path);
  };

  const useKept = (id: string) => {
    void change({ ttsVoice: ttsVoiceValue({ kind: "designed", voiceId: id }) });
  };

  const deleteKept = async (id: string) => {
    if (armedId !== id) {
      setArmedId(id);
      return;
    }
    setArmedId(null);
    try {
      await api.deleteTtsVoice(id);
      await reload();
    } catch (error) {
      // The daemon refused: the list stays as it is, and the refusal shows where the
      // other outcomes of the tab show.
      setNotice(failure(error));
    }
  };

  const startInstall = async () => {
    try {
      await api.installTtsEngine();
    } catch {
      // The polling of the tab tells how it ended.
    }
  };

  // The numbers of the tab, one decimal, the separator of the language of the page.
  const gb = (bytes: number): string => gigabytes(bytes).toFixed(1).replace(".", lang === "fr" ? "," : ".");

  // The sentence of the row of the engine, and its quiet line, by the state the daemon gave.
  let engineDescription: string | undefined;
  let engineNote: ReactNode | undefined;
  if (status) {
    const needed = gb(status.totalBytes - status.downloadedBytes);
    const free = status.diskFreeBytes === null ? null : gb(status.diskFreeBytes);
    const sizeNote = free === null ? undefined : s("ttsInstallSize", { needed, free });
    if (status.state === "missing") {
      engineDescription = free === null || !status.environment ? s("ttsStateMissing") : s("ttsVoiceMissing");
      engineNote = sizeNote;
    } else if (status.state === "installing") {
      engineDescription = s("ttsInstallingLabel");
      const progress = status.progress;
      if (progress) {
        const step =
          progress.step === "download"
            ? s("ttsStepDownload", {
                model: TTS_MODELS.find((model) => model.key === progress.label)?.label ?? progress.label,
              })
            : s("ttsStepEnvironment");
        engineNote = (
          <>
            {step}
            <span className="tts-progress">
              <span style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
            </span>
          </>
        );
      }
    } else if (status.state === "ready") {
      engineDescription = s("ttsStateReady");
      const resident = TTS_MODELS.filter((model) => status.resident.includes(model.key))
        .map((model) => model.label)
        .join(", ");
      engineNote = resident ? s("ttsReadyResident", { models: resident }) : s("ttsReadyIdle");
    } else {
      const code = status.error?.code;
      if (code === "uv_missing") {
        engineDescription = s("ttsErrorUv");
      } else if (code === "disk_full" && free !== null) {
        engineDescription = s("ttsErrorDisk", { free, needed });
      } else {
        // The daemon writes the other sentences in English: they show as it wrote them.
        // disk_full without a free number says the same: its sentence needs both numbers.
        engineDescription = status.error?.message ?? "";
      }
    }
  }

  return (
    <div className="settings-column">
      <SettingGroup title={t("voiceOutputGroup")}>
        <SettingRow label={t("voiceMode")} description={s("voiceModeDesc")}>
          <div className="seg" role="group" aria-label={t("voiceMode")}>
            {VOICE_MODE_OPTIONS.map((option) => (
              <button
                key={option.mode}
                type="button"
                className={`seg-btn${settings.voiceMode === option.mode ? " is-on" : ""}`}
                aria-pressed={settings.voiceMode === option.mode}
                onClick={() => void change({ voiceMode: option.mode })}
              >
                {t(option.labelKey)}
              </button>
            ))}
          </div>
        </SettingRow>
        <SwitchRow
          id="set-tts"
          label={t("enableTts")}
          description={s("ttsDesc")}
          checked={settings.ttsEnabled}
          onChange={(enabled) => void change({ ttsEnabled: enabled })}
        />
        <SwitchRow
          id="set-auto-speak"
          label={t("autoSpeak")}
          description={s("autoSpeakDesc")}
          checked={settings.autoSpeakReplies}
          disabled={!settings.ttsEnabled}
          onChange={(enabled) => void change({ autoSpeakReplies: enabled })}
        />
      </SettingGroup>

      {settings.voiceMode === "qwen" && status && (
        <SettingGroup title={t("qwenVoice")}>
          <SettingRow label={s("ttsEngineLabel")} description={engineDescription} note={engineNote}>
            {(status.state === "missing" || status.state === "error") && (
              <button type="button" className="btn btn-sm" onClick={() => void startInstall()}>
                {status.state === "error" ? t("retryAction") : s("ttsInstallAction")}
              </button>
            )}
          </SettingRow>
          <SettingRow label={s("ttsVoiceLabel")} htmlFor="set-tts-voice" wide>
            <div className="set-control">
              <select
                id="set-tts-voice"
                className="field"
                value={settings.ttsVoice}
                onChange={(event) => void change({ ttsVoice: event.target.value })}
              >
                {voiceOptions(status, settings.ttsVoice, s).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.hint ? `${option.label} (${option.hint})` : option.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => speakSampleViaShellOrBrowser(TTS_SAMPLE_TEXT[speechLang], speechLang, settings.voiceMode)}
              >
                {s("ttsListenAction")}
              </button>
            </div>
          </SettingRow>
          {parseTtsVoice(settings.ttsVoice).kind === "preset" && (
            <TextField
              id="set-tts-instruct"
              label={s("ttsStyleLabel")}
              description={s("ttsStyleDesc")}
              placeholder={s("ttsStylePlaceholder")}
              maxLength={200}
              value={settings.ttsInstruct}
              onCommit={(next) => void change({ ttsInstruct: next })}
            />
          )}
        </SettingGroup>
      )}

      {settings.voiceMode === "qwen" && status && (
        <TtsStudio
          phase={phase}
          draft={draft}
          description={description}
          onDescriptionChange={setDescription}
          busy={busy}
          notice={notice}
          onTry={() => void tryDesign()}
          onKeep={(voiceName) => keepVoice(voiceName)}
        />
      )}

      {settings.voiceMode === "qwen" && status && (
        <TtsVoicesGroup
          voices={status.voices}
          armedId={armedId}
          onListen={listenKept}
          onUse={useKept}
          onDelete={(id) => void deleteKept(id)}
        />
      )}

      <SettingGroup title={t("microphone")}>
        <SwitchRow
          id="set-always-on-mic"
          label={t("alwaysOnMic")}
          description={s("alwaysOnDesc")}
          checked={alwaysOn}
          onChange={(enabled) => void change({ alwaysOnMicrophone: enabled })}
        />
        <SwitchRow
          id="set-wake-word"
          label={t("wakeWordEnabled", { name })}
          // A row at rest says why: without the microphone always on, the wake phrase is never heard.
          description={alwaysOn ? t("wakeWordHint") : t("wakeWordNeedsAlwaysOn")}
          checked={settings.wakeWordEnabled ?? true}
          disabled={!alwaysOn}
          onChange={(enabled) => void change({ wakeWordEnabled: enabled })}
        />
        <SwitchRow
          id="set-voice-local-commands"
          label={s("voiceShortcutsSwitch")}
          // The hint of the switch is the summary of the list that follows it.
          checked={settings.voiceLocalCommands}
          onChange={(enabled) => void change({ voiceLocalCommands: enabled })}
        />
        {settings.voiceLocalCommands && <VoiceShortcutsList />}
        <SettingRow label={t("hotkey")} description={s("hotkeyDesc")}>
          {/* A key combination is read as a key: the mono type of an identifier, in the chip of a value */}
          <SettingValue isKey>{s("hotkeyValue")}</SettingValue>
        </SettingRow>
      </SettingGroup>

      <VoiceLatencyCard />
    </div>
  );
};

/**
 * The phrases the voice runs without the assistant, grouped as the shortcuts are: a group by
 * row of LOCAL_COMMAND_GROUPS, one line by phrase, in French and in English (both languages
 * are matched whatever the setting). The list waits closed; its summary is the hint the
 * switch points at.
 */
export const VoiceShortcutsList: React.FC = () => {
  const s = useStr();
  return (
    <SettingBlock flush>
      <details className="connector-guide">
        {/* The chevron of the console instead of the marker of the browser */}
        <summary>
          <span>{s("voiceShortcutsHint")}</span>
          <IconChevron size={12} className="disclosure-chevron" />
        </summary>
        {LOCAL_COMMAND_GROUPS.map((group) => {
          const titleKey = SHORTCUT_GROUP_KEYS[group.id];
          if (!titleKey) return null;
          const title = s(titleKey);
          return (
            <React.Fragment key={group.id}>
              <SettingNote>{title}</SettingNote>
              <SettingList label={title}>
                {group.phrases.map((phrase) => (
                  <li key={phrase.kind}>{`${phrase.fr} / ${phrase.en}`}</li>
                ))}
              </SettingList>
            </React.Fragment>
          );
        })}
      </details>
      {/* The spoken stop is a way in of its own (D12): the page says what the two words do. */}
      <SettingNote>{s("voiceShortcutsSpokenNote")}</SettingNote>
    </SettingBlock>
  );
};

/** The rows of the card of the clocks, one by way the request began, in the order of the table (D5). */
const LATENCY_ROWS: ReadonlyArray<{ group: VoiceLatencyGroupName; labelKey: SettingsStringKey }> = [
  { group: "shortcut_live", labelKey: "latencyGroupShortcutLive" },
  { group: "shortcut", labelKey: "latencyGroupShortcut" },
  { group: "turn", labelKey: "latencyGroupTurn" },
];

/** The columns of the card, one by clock of the turn (D5). */
const LATENCY_COLUMNS: ReadonlyArray<{ clock: VoiceClockName; labelKey: SettingsStringKey }> = [
  { clock: "feedback", labelKey: "latencyColFeedback" },
  { clock: "action", labelKey: "latencyColAction" },
  { clock: "answer", labelKey: "latencyColAnswer" },
  { clock: "done", labelKey: "latencyColDone" },
];

/**
 * The card of the clocks at the end of the tab Voix (D5): the p50 and p95 of each clock by way
 * the request began, over the last seven days, and the line on the tap and the hold. A daemon
 * before this round has no route: the card keeps its empty state, without an error.
 */
export const VoiceLatencyCard: React.FC = () => {
  const s = useStr();
  const lang = useLang();
  // Null until the daemon answered; failed, when the route is missing.
  const [report, setReport] = useState<VoiceLatencyReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    api.getVoiceLatency(7).then(
      (next) => {
        if (active) setReport(next);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  // Nothing is claimed before the daemon answered.
  if (!report && !failed) return null;
  const byGroup = new Map((report?.groups ?? []).map((group) => [group.group, group]));
  const measured = (report?.groups ?? []).reduce((sum, group) => sum + group.count, 0);
  const since = report?.since
    ? new Date(report.since).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US")
    : null;

  return (
    <SettingGroup title={s("latencyTitle")}>
      {measured === 0 ? (
        <SettingNote>{s("latencyEmpty")}</SettingNote>
      ) : (
        <>
          <SettingBlock flush>
            <div className="set-scroll">
              <table className="table set-table">
                <colgroup>
                  <col style={{ width: "32%" }} />
                  <col style={{ width: "17%" }} />
                  <col style={{ width: "17%" }} />
                  <col style={{ width: "17%" }} />
                  <col style={{ width: "17%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">{s("latencyTitle")}</th>
                    {LATENCY_COLUMNS.map((column) => (
                      <th key={column.clock} scope="col">
                        {s(column.labelKey)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {LATENCY_ROWS.map((row) => {
                    const group = byGroup.get(row.group);
                    return (
                      <tr key={row.group}>
                        <td>
                          {s(row.labelKey)}{" "}
                          <span className="t-idle">{s("latencyRowN", { n: group?.count ?? 0 })}</span>
                        </td>
                        {LATENCY_COLUMNS.map((column) => {
                          const clock = group?.clocks[column.clock];
                          return (
                            <td key={column.clock}>{clock ? `${clock.p50} / ${clock.p95}` : "-"}</td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SettingBlock>
          <SettingNote>
            {since ? `${s("latencyMeasure")} ${s("latencySince", { since })}` : s("latencyMeasure")}
          </SettingNote>
        </>
      )}
      <SettingNote>{s("latencyTapHold")}</SettingNote>
    </SettingGroup>
  );
};

export interface TtsStudioProps {
  /** The attempt under way: idle, working, or ready with the name of its draft. */
  phase: "idle" | "working" | "ready";
  draft: string | null;
  description: string;
  onDescriptionChange: (next: string) => void;
  busy: boolean;
  notice: string | null;
  onTry: () => void;
  /** Answers true when the voice is kept; false, or a refusal, when it was not kept. */
  onKeep: (name: string) => boolean | Promise<boolean>;
}

/** The studio: a voice made from a description, heard at once, then named and kept. */
export const TtsStudio: React.FC<TtsStudioProps> = ({
  phase,
  draft,
  description,
  onDescriptionChange,
  busy,
  notice,
  onTry,
  onKeep,
}) => {
  const s = useStr();
  const lang = useLang();
  // The name waits for "Garder cette voix": nothing is saved before it, so a plain field.
  const [voiceName, setVoiceName] = useState("");
  // One keep at a time: the button waits for the answer.
  const [keeping, setKeeping] = useState(false);

  const listenDraft = () => {
    const path = draft ? ttsDraftAudioPath(draft) : null;
    if (path) void playTtsAudioViaShellOrBrowser(path);
  };

  const submitKeep = () => {
    const trimmed = voiceName.trim();
    if (!trimmed || keeping) return;
    setKeeping(true);
    void Promise.resolve(onKeep(trimmed))
      .then((kept) => {
        // The name clears when the voice is kept. A keep the daemon refused keeps it, so a
        // retry does not retype it.
        if (kept) setVoiceName("");
      })
      .catch(() => undefined)
      .finally(() => setKeeping(false));
  };

  return (
    <SettingGroup title={s("ttsDesignGroup")}>
      <SettingRow label={s("ttsDesignLabel")} htmlFor="set-tts-design" description={s("ttsDesignDesc")} wide>
        <div className="set-control">
          <input
            id="set-tts-design"
            className="field"
            type="text"
            maxLength={400}
            value={description}
            placeholder={s("ttsDesignPlaceholder")}
            onChange={(event) => onDescriptionChange(event.target.value)}
          />
          {phase === "ready" ? (
            <>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={listenDraft}>
                {s("ttsListenAction")}
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={onTry}>
                {s("ttsDesignAgain")}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || description.trim().length === 0}
              onClick={onTry}
            >
              {s("ttsDesignAction")}
            </button>
          )}
        </div>
      </SettingRow>
      <SettingBlock flush>
        {TTS_DESIGN_EXAMPLES[lang].map((example) => (
          <button key={example} type="button" className="btn btn-sm" onClick={() => onDescriptionChange(example)}>
            {example}
          </button>
        ))}
      </SettingBlock>
      {phase === "working" && <SettingNote live>{s("ttsDesignWorking")}</SettingNote>}
      {notice && <SettingNote live>{notice}</SettingNote>}
      {phase === "ready" && (
        <SettingRow label={s("ttsKeepNameLabel")} htmlFor="set-tts-design-name" wide>
          <div className="set-control">
            <input
              id="set-tts-design-name"
              className="field"
              type="text"
              maxLength={40}
              value={voiceName}
              onChange={(event) => setVoiceName(event.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={keeping || voiceName.trim().length === 0}
              onClick={submitKeep}
            >
              {s("ttsKeepAction")}
            </button>
          </div>
        </SettingRow>
      )}
    </SettingGroup>
  );
};

export interface TtsVoicesGroupProps {
  voices: TtsDesignedVoice[];
  /** The id of the voice whose delete button is armed, or null. */
  armedId: string | null;
  onListen: (id: string) => void;
  onUse: (id: string) => void;
  onDelete: (id: string) => void;
}

/** The voices kept so far: one line each, heard, used, and deleted in two clicks. */
export const TtsVoicesGroup: React.FC<TtsVoicesGroupProps> = ({ voices, armedId, onListen, onUse, onDelete }) => {
  const s = useStr();
  return (
    <SettingGroup title={s("ttsMineGroup")}>
      {voices.length === 0 ? (
        <SettingNote>{s("ttsMineEmpty")}</SettingNote>
      ) : (
        <SettingList label={s("ttsMineGroup")}>
          {voices.map((voice) => (
            <SettingItem key={voice.id} label={voice.name} description={voice.description} wide>
              <div className="set-control">
                <button type="button" className="btn btn-sm" onClick={() => onListen(voice.id)}>
                  {s("ttsListenAction")}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => onUse(voice.id)}>
                  {s("ttsUseAction")}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => onDelete(voice.id)}>
                  {armedId === voice.id ? s("ttsDeleteConfirm") : s("ttsDeleteAction")}
                </button>
              </div>
            </SettingItem>
          ))}
        </SettingList>
      )}
    </SettingGroup>
  );
};
