import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentAvailability,
  BaseSkill,
  ByokProvidersPayload,
  ComputerUseStatus,
  ModelsCatalogPayload,
  ProjectRecord,
  SkillSourceInfo,
  ThinnySettings,
} from "@thinnytt/shared";
import { api } from "../api";
import { useLang, useT } from "../i18n";
import { str, type SettingsStringKey } from "../settingsStrings";
import { AgentsPane } from "./settings/AgentsPane";
import { AssistantPane } from "./settings/AssistantPane";
import { ByokPane } from "./settings/ByokPane";
import { GeneralPane } from "./settings/GeneralPane";
import { MacControlPane } from "./settings/MacControlPane";
import { MessagesPane } from "./settings/MessagesPane";
import { ProjectsPane } from "./settings/ProjectsPane";
import { ServicesPane } from "./settings/ServicesPane";
import { SkillsPane } from "./settings/SkillsPane";
import { VoicePane } from "./settings/VoicePane";
import {
  SettingsProvider,
  keyMissing,
  type SettingsBag,
  type SettingsStatus,
} from "./settings/primitives";

/** A tab of the settings: one job of the reader. */
export type SettingsTab =
  | "general"
  | "assistant"
  | "byok"
  | "voice"
  | "agents"
  | "skills"
  | "projects"
  | "mac"
  | "messages"
  | "services";

/** The tabs in the order the reader comes to them: the console, the assistant, its keys, its voice, its agents, then what it acts with. */
export const SETTINGS_TABS: readonly SettingsTab[] = [
  "general",
  "assistant",
  "byok",
  "voice",
  "agents",
  "skills",
  "projects",
  "mac",
  "messages",
  "services",
];

const TAB_LABEL: Record<SettingsTab, SettingsStringKey> = {
  general: "tabGeneral",
  assistant: "tabAssistant",
  byok: "tabByok",
  voice: "tabVoice",
  agents: "tabAgents",
  skills: "tabSkills",
  projects: "tabProjects",
  mac: "tabMac",
  messages: "tabMessages",
  services: "tabServices",
};

/** Why a tab wears the round dot of the console: something there waits for the reader. */
export type Attention = "to-configure" | "missing";

export interface TabAttention {
  kind: Attention;
  /** The sentence that says what waits, read by assistive technology with the name of the tab. */
  reason: SettingsStringKey;
}

/**
 * What a tab holds that waits for the reader, or null when it holds nothing. Nothing is claimed
 * before the daemon answered.
 */
export function tabAttention(
  tab: SettingsTab,
  settings: ThinnySettings,
  agents: readonly AgentAvailability[],
  status: SettingsStatus,
): TabAttention | null {
  switch (tab) {
    case "assistant":
      return keyMissing(settings.jarvisProvider, status.catalog, status.assistantKeySaved)
        ? { kind: "missing", reason: "attentionKey" }
        : null;
    case "byok": {
      // The tab wears the dot while BYOK is asked for and no key answers it.
      if (settings.byokEnabled !== true) return null;
      if (!status.byok) return null;
      return status.byok.anyKeyConfigured ? null : { kind: "missing", reason: "attentionByok" };
    }
    case "mac": {
      const cua = status.computerUse;
      if (!settings.computerUseEnabled || !cua) return null;
      return !cua.accessibility || !cua.screenRecording
        ? { kind: "to-configure", reason: "attentionPermission" }
        : null;
    }
    case "agents": {
      // Only the agent of a new session is needed: the others are optional, and a Mac without
      // them holds nothing that waits.
      const wanted = agents.find((agent) => agent.agentType === settings.defaultAgent);
      if (!wanted || wanted.installed) return null;
      // The custom ACP agent is not missing while no command was given for it.
      if (wanted.agentType === "acp" && !settings.acpCommand.trim()) return null;
      return { kind: "missing", reason: "attentionAgent" };
    }
    default:
      return null;
  }
}

/** The round dot of the console a tab wears: red when something is missing, yellow when a permission is to grant. */
export function attentionDot(kind: Attention): string {
  return kind === "missing" ? "dot-error" : "dot-running";
}

/** The tab a key of the tab row lands on, or null when the key is not one of them. */
export function tabForKey(from: SettingsTab, key: string): SettingsTab | null {
  const index = SETTINGS_TABS.indexOf(from);
  const count = SETTINGS_TABS.length;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return SETTINGS_TABS[(index + 1) % count] ?? null;
    case "ArrowLeft":
    case "ArrowUp":
      return SETTINGS_TABS[(index - 1 + count) % count] ?? null;
    case "Home":
      return SETTINGS_TABS[0] ?? null;
    case "End":
      return SETTINGS_TABS[count - 1] ?? null;
    default:
      return null;
  }
}

export interface SettingsPanelProps {
  settings: ThinnySettings;
  agents: AgentAvailability[];
  /** Projects whose own skills can be listed. */
  projects?: ProjectRecord[];
  /** The skill base bundled with ThinnyTT, empty when it is not installed. */
  skillBase?: readonly BaseSkill[];
  /** The sources of that base, with what their skills need and whether this machine has it. */
  skillSources?: readonly SkillSourceInfo[];
  /** Searches the base through the daemon, so a French word finds an English skill. */
  onSearchSkills?: (query: string) => Promise<BaseSkill[]>;
  /** What the console already knows when the page opens. What is missing is read from the daemon. */
  status?: Partial<SettingsStatus>;
  /** The open tab. The console keeps it, so the settings reopen where they were left. */
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  /** Changes settings at once, and answers with the settings the daemon keeps. */
  onUpdateSettings: (patch: Partial<ThinnySettings>) => Promise<unknown>;
}

/**
 * The settings of the console: a page with one tab per job. Every change is saved at once, and
 * is shown before the daemon answers. A tab that holds a blocker wears the round state dot of
 * the console, so the tab row says what waits without a click.
 */
export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  agents,
  projects = [],
  skillBase = [],
  skillSources = [],
  onSearchSkills,
  status: known = {},
  tab,
  onTabChange,
  onUpdateSettings,
}) => {
  const t = useT();
  const lang = useLang();
  const [catalog, setCatalog] = useState<ModelsCatalogPayload | null>(known.catalog ?? null);
  const [assistantKeySaved, setAssistantKeySaved] = useState(known.assistantKeySaved ?? false);
  const [computerUse, setComputerUse] = useState<ComputerUseStatus | null>(known.computerUse ?? null);
  const [byok, setByok] = useState<ByokProvidersPayload | null>(known.byok ?? null);
  // The changes the daemon has not answered yet, already applied to what the page shows.
  const [pending, setPending] = useState<Partial<ThinnySettings>>({});
  const [error, setError] = useState("");
  // How many changes of each setting the daemon still owes an answer: the first to come back
  // must not uncover an older value while a later one is on its way.
  const inFlight = useRef(new Map<keyof ThinnySettings, number>());
  // A tab that was opened keeps its pane mounted, hidden: its fields and its scroll stay.
  const visited = useRef(new Set<SettingsTab>([tab]));
  visited.current.add(tab);
  const tabRefs = useRef(new Map<SettingsTab, HTMLButtonElement | null>());

  // What says whether a tab wears a dot: what the console did not bring is read once, when the
  // settings open.
  useEffect(() => {
    let active = true;
    if (!known.catalog) {
      void api.getModelsCatalog().then(
        (res) => {
          if (!active) return;
          setCatalog(res);
          setAssistantKeySaved(res.assistantKeySaved ?? false);
        },
        () => undefined,
      );
    }
    if (!known.computerUse) {
      void api.getComputerUseStatus().then(
        (res) => {
          if (active) setComputerUse(res);
        },
        () => undefined,
      );
    }
    if (!known.byok) {
      void api.getByokProviders().then(
        (res) => {
          if (active) setByok(res);
        },
        () => undefined,
      );
    }
    return () => {
      active = false;
    };
  }, [known.catalog, known.computerUse, known.byok]);

  const change = async (patch: Partial<ThinnySettings>): Promise<boolean> => {
    const keys = Object.keys(patch) as (keyof ThinnySettings)[];
    setPending((prev) => ({ ...prev, ...patch }));
    setError("");
    for (const key of keys) inFlight.current.set(key, (inFlight.current.get(key) ?? 0) + 1);
    let kept = true;
    try {
      await onUpdateSettings(patch);
    } catch (err) {
      kept = false;
      // A failure of the network says nothing the reader can use: the page says what happened to
      // the setting. A refusal of the daemon is said after that.
      const reason = err instanceof TypeError ? "" : err instanceof Error ? err.message : "";
      setError(reason ? `${str(lang, "saveFailed")} (${reason})` : str(lang, "saveFailed"));
    } finally {
      for (const key of keys) {
        const left = (inFlight.current.get(key) ?? 1) - 1;
        if (left > 0) {
          inFlight.current.set(key, left);
          continue;
        }
        inFlight.current.delete(key);
        setPending((prev) => {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    }
    return kept;
  };

  const shown = useMemo<ThinnySettings>(
    () => (Object.keys(pending).length === 0 ? settings : { ...settings, ...pending }),
    [settings, pending],
  );
  const status = useMemo<SettingsStatus>(
    () => ({ catalog, assistantKeySaved, computerUse, byok }),
    [catalog, assistantKeySaved, computerUse, byok],
  );
  const bag: SettingsBag = {
    settings: shown,
    agents,
    change,
    status,
    setAssistantKeySaved,
    setComputerUse,
    setByok,
  };

  return (
    <SettingsProvider value={bag}>
      <div className="settings">
        <div className="settings-tabs" role="tablist" aria-label={str(lang, "tabsLabel")}>
          {SETTINGS_TABS.map((id) => {
            const attention = tabAttention(id, shown, agents, status);
            return (
              <button
                key={id}
                id={`settings-tab-${id}`}
                ref={(element) => {
                  tabRefs.current.set(id, element);
                }}
                type="button"
                role="tab"
                className={`settings-tab${id === tab ? " is-on" : ""}`}
                aria-selected={id === tab}
                aria-controls={`settings-pane-${id}`}
                tabIndex={id === tab ? 0 : -1}
                onClick={() => onTabChange(id)}
                // The arrows walk the tabs and open the one they land on.
                onKeyDown={(event) => {
                  const next = tabForKey(id, event.key);
                  if (!next) return;
                  event.preventDefault();
                  onTabChange(next);
                  tabRefs.current.get(next)?.focus();
                }}
              >
                {attention && <i className={`dot ${attentionDot(attention.kind)}`} aria-hidden="true" />}
                <span>{str(lang, TAB_LABEL[id])}</span>
                {attention && <span className="vh">{str(lang, attention.reason)}</span>}
              </button>
            );
          })}
        </div>

        {error && (
          <div className="settings-alert">
            <div className="notice notice-err" role="alert">
              <span>{error}</span>
              <button type="button" className="mini-btn" onClick={() => setError("")}>
                {t("dismiss")}
              </button>
            </div>
          </div>
        )}

        {SETTINGS_TABS.map((id) => (
          <div
            key={id}
            id={`settings-pane-${id}`}
            role="tabpanel"
            aria-labelledby={`settings-tab-${id}`}
            className="settings-pane"
            hidden={id !== tab}
          >
            {visited.current.has(id) && (
              <>
                {id === "general" && <GeneralPane />}
                {id === "assistant" && <AssistantPane />}
                {id === "byok" && <ByokPane />}
                {id === "voice" && <VoicePane />}
                {id === "agents" && <AgentsPane />}
                {id === "skills" && (
                  <SkillsPane
                    projects={projects}
                    skillBase={skillBase}
                    skillSources={skillSources}
                    onSearchSkills={onSearchSkills}
                  />
                )}
                {id === "projects" && (
                  <ProjectsPane
                    active={tab === "projects"}
                    projects={projects}
                    skillBase={skillBase}
                    skillSources={skillSources}
                    onSearchSkills={onSearchSkills}
                  />
                )}
                {id === "mac" && <MacControlPane />}
                {id === "messages" && <MessagesPane />}
                {id === "services" && <ServicesPane />}
              </>
            )}
          </div>
        ))}
      </div>
    </SettingsProvider>
  );
};
