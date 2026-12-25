import type { ComposerCommand } from "../api";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentAvailability,
  BaseSkill,
  ByokProvidersPayload,
  ComputerUseStatus,
  ModelsCatalogPayload,
  ProjectRecord,
  ReadinessReport,
  SkillSourceInfo,
  ThinnySettings,
} from "@thinnytt/shared";
import { api } from "../api";
import { useLang, useT } from "../i18n";
import { str, type SettingsStringKey } from "../settingsStrings";
import { AgentsPane } from "./settings/AgentsPane";
import { AssistantPane } from "./settings/AssistantPane";
import { GeneralPane } from "./settings/GeneralPane";
import { AutomationsPane } from "./settings/AutomationsPane";
import { MarketplacePane } from "./settings/MarketplacePane";
import { HarnessPane } from "./settings/HarnessPane";
import { MacControlPane } from "./settings/MacControlPane";
import { ProjectsPane } from "./settings/ProjectsPane";
import { ReadinessPane, useReadiness } from "./settings/ReadinessPane";
import {
  AppearancePane,
  BrowserPane,
  DevicesPane,
  NotificationsPane,
  PluginsPane,
  ProvidersPane,
  VaultPane,
} from "./settings/SettingsPages";
import { SkillsPane } from "./settings/SkillsPane";
import { UsagePane } from "./settings/UsagePane";
import { VoicePane } from "./settings/VoicePane";
import {
  SETTINGS_GROUPS,
  SETTINGS_TABS,
  TAB_LABEL,
  searchSettings,
  type SettingsTab,
} from "./settings/settingsNav";
import {
  SettingsProvider,
  keyMissing,
  type SettingsBag,
  type SettingsStatus,
} from "./settings/primitives";

export type { SettingsTab } from "./settings/settingsNav";
export { SETTINGS_GROUPS, SETTINGS_TABS } from "./settings/settingsNav";

/** Why a page wears the round dot of the console: something there waits for the reader. */
export type Attention = "to-configure" | "missing";

export interface TabAttention {
  kind: Attention;
  /** The sentence that says what waits, read by assistive technology with the name of the page. */
  reason: SettingsStringKey;
}

/**
 * What a page holds that waits for the reader, or null when it holds nothing. Nothing is claimed
 * before the daemon answered. The page of readiness takes the report the console already holds.
 */
export function tabAttention(
  tab: SettingsTab,
  settings: ThinnySettings,
  agents: readonly AgentAvailability[],
  status: SettingsStatus,
  readiness?: ReadinessReport | null,
): TabAttention | null {
  switch (tab) {
    case "providers": {
      // The key of the assistant comes first: without it the assistant does not answer.
      if (keyMissing(settings.assistantProvider, status.catalog, status.assistantKeySaved)) {
        return { kind: "missing", reason: "attentionKey" };
      }
      // Then the page wears the dot while BYOK is asked for and no key answers it.
      if (settings.byokEnabled !== true || !status.byok) return null;
      return status.byok.anyKeyConfigured ? null : { kind: "missing", reason: "attentionByok" };
    }
    case "readiness":
      // The page wears the dot while one check of the report is a problem.
      if (!readiness) return null;
      return readiness.checks.some((check) => check.state === "problem")
        ? { kind: "missing", reason: "attentionReadiness" }
        : null;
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

/** The round dot of the console a page wears: red when something is missing, yellow when a permission is to grant. */
export function attentionDot(kind: Attention): string {
  return kind === "missing" ? "dot-error" : "dot-running";
}

/**
 * The page the arrows of the column land on, among the pages shown, or null when the key is not
 * one of them. From a page that is not shown, the arrows go to the first one shown.
 */
export function tabForKey(shown: readonly SettingsTab[], from: SettingsTab, key: string): SettingsTab | null {
  const count = shown.length;
  if (count === 0) return null;
  const index = shown.indexOf(from);
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return shown[(index + 1) % count] ?? null;
    case "ArrowLeft":
    case "ArrowUp":
      return index <= 0 ? shown[count - 1] ?? null : shown[index - 1] ?? null;
    case "Home":
      return shown[0] ?? null;
    case "End":
      return shown[count - 1] ?? null;
    default:
      return null;
  }
}

export interface SettingsNavProps {
  /** The page that is open. */
  open: SettingsTab;
  /** What was typed in the search. Blank: the whole column shows. */
  query: string;
  /** What a page holds that waits for the reader. */
  attention: (tab: SettingsTab) => TabAttention | null;
  onOpen: (tab: SettingsTab) => void;
  onQuery: (query: string) => void;
}

/**
 * The column of the settings, as T3 Code and Paseo draw theirs: a search at its top, then the
 * groups of pages. A request narrows the column to the pages it finds, each with the words that
 * answered. One page alone is a stop of the keyboard; the arrows walk the pages shown.
 */
export const SettingsNav: React.FC<SettingsNavProps> = ({ open, query, attention, onOpen, onQuery }) => {
  const lang = useLang();
  const found = searchSettings(query, lang);
  const shown: readonly SettingsTab[] = found ? found.map((hit) => hit.tab) : SETTINGS_TABS;
  const answered = new Map((found ?? []).map((hit) => [hit.tab, hit.words] as const));
  // The open page is the stop of the column while it is shown; otherwise the first page shown is.
  const stop = shown.includes(open) ? open : shown[0];
  const tabRefs = useRef(new Map<SettingsTab, HTMLButtonElement | null>());

  const choose = (tab: SettingsTab): void => {
    onOpen(tab);
    // The request has done its work: the page shows its place in the groups.
    onQuery("");
  };

  const entry = (id: SettingsTab) => {
    const waits = attention(id);
    const words = answered.get(id);
    return (
      <button
        key={id}
        id={`settings-tab-${id}`}
        ref={(element) => {
          tabRefs.current.set(id, element);
        }}
        type="button"
        className={`settings-tab${id === open ? " is-on" : ""}`}
        aria-current={id === open ? "page" : undefined}
        tabIndex={id === stop ? 0 : -1}
        // A dot is read with its word: the reason is named by the tooltip of the tab.
        title={waits ? str(lang, waits.reason) : undefined}
        onClick={() => choose(id)}
        onKeyDown={(event) => {
          const next = tabForKey(shown, id, event.key);
          if (!next) return;
          event.preventDefault();
          choose(next);
          tabRefs.current.get(next)?.focus();
        }}
      >
        {waits && <i className={`dot ${attentionDot(waits.kind)}`} aria-hidden="true" />}
        <span>{str(lang, TAB_LABEL[id])}</span>
        {waits && <span className="vh">{str(lang, waits.reason)}</span>}
        {words && <small className="settings-nav-words">{words.join(", ")}</small>}
      </button>
    );
  };

  return (
    <nav className={`settings-tabs${found ? " is-searching" : ""}`} aria-label={str(lang, "navLabel")}>
      <input
        className="field settings-nav-search"
        type="search"
        placeholder={str(lang, "navSearchLabel")}
        aria-label={str(lang, "navSearchLabel")}
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onQuery("");
            return;
          }
          if (event.key !== "ArrowDown" && event.key !== "Enter") return;
          if (!stop) return;
          event.preventDefault();
          if (event.key === "Enter") choose(stop);
          tabRefs.current.get(stop)?.focus();
        }}
      />
      {found && found.length === 0 && <p className="settings-nav-empty">{str(lang, "navSearchEmpty")}</p>}
      {found
        ? found.map((hit) => entry(hit.tab))
        : SETTINGS_GROUPS.map((group) => [
            // The key tells a heading from a page of the same name, as the group and the page of the agents.
            // The key tells a heading from a page of the same name, as the group and the page of the agents.
            <p key={`group-${group.id}`} className="settings-nav-heading" id={`settings-group-${group.id}`}>
              {str(lang, group.label)}
            </p>,
            ...group.pages.map(entry),
          ])}
    </nav>
  );
};

export interface SettingsPanelProps {
  settings: ThinnySettings;
  agents: AgentAvailability[];
  /** The projects of the console, which the pages Inventaire and Projets read. */
  projects?: ProjectRecord[];
  commandCatalog?: readonly ComposerCommand[];
  hookRevision?: number;
  /** The skill base bundled with ThinnyTT, empty when it is not installed. */
  skillBase?: readonly BaseSkill[];
  /** The sources of that base, with what their skills need and whether this machine has it. */
  skillSources?: readonly SkillSourceInfo[];
  /** Searches the base through the daemon, so a French word finds an English skill. */
  onSearchSkills?: (query: string) => Promise<BaseSkill[]>;
  /** What the console already knows when the page opens. What is missing is read from the daemon. */
  status?: Partial<SettingsStatus>;
  /** The open page. The console keeps it, so the settings reopen where they were left. */
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  /** Changes settings at once, and answers with the settings the daemon keeps. */
  onUpdateSettings: (patch: Partial<ThinnySettings>) => Promise<unknown>;
}

/**
 * The settings of the console: a column of pages, grouped as T3 Code and Paseo group theirs,
 * with a search. Every change is saved at once, and is shown before the daemon answers. A page
 * that holds a blocker wears the round state dot of the console, so the column says what waits
 * without a click.
 */
export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  agents,
  projects = [],
  commandCatalog,
  hookRevision,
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
  // What was typed in the search of the column.
  const [query, setQuery] = useState("");
  // The changes the daemon has not answered yet, already applied to what the page shows.
  const [pending, setPending] = useState<Partial<ThinnySettings>>({});
  const [error, setError] = useState("");
  // How many changes of each setting the daemon still owes an answer: the first to come back
  // must not uncover an older value while a later one is on its way.
  const inFlight = useRef(new Map<keyof ThinnySettings, number>());
  // A page that was opened keeps its pane mounted, hidden: its fields and its scroll stay.
  const visited = useRef(new Set<SettingsTab>([tab]));
  visited.current.add(tab);

  // What says whether a page wears a dot: what the console did not bring is read once, when the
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
  // What the checks of readiness say: the hook reads once, then follows the event of the daemon.
  const readiness = useReadiness();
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
        <SettingsNav
          open={tab}
          query={query}
          attention={(id) => tabAttention(id, shown, agents, status, readiness)}
          onOpen={onTabChange}
          onQuery={setQuery}
        />
        <div className="settings-body">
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
            <section
              key={id}
              id={`settings-pane-${id}`}
              aria-labelledby={`settings-tab-${id}`}
              className="settings-pane"
              hidden={id !== tab}
            >
              {visited.current.has(id) && (
                <>
                  {id === "general" && <GeneralPane />}
                  {id === "readiness" && <ReadinessPane onChangeTab={onTabChange} />}
                  {id === "appearance" && <AppearancePane />}
                  {id === "voice" && <VoicePane />}
                  {id === "notifications" && <NotificationsPane />}
                  {id === "providers" && <ProvidersPane />}
                  {id === "assistant" && <AssistantPane />}
                  {id === "agents" && <AgentsPane onOpenProviders={() => onTabChange("providers")} />}
                  {id === "skills" && (
                    <SkillsPane
                      skillBase={skillBase}
                      skillSources={skillSources}
                      onSearchSkills={onSearchSkills}
                      onOpenInventory={() => onTabChange("inventory")}
                    />
                  )}
                  {id === "inventory" && <HarnessPane projects={projects} />}
                  {id === "marketplace" && <MarketplacePane />}
                  {id === "automations" && <AutomationsPane active={tab === "automations"} projects={projects} commandCatalog={commandCatalog} hookRevision={hookRevision} />}
                  {id === "projects" && (
                    <ProjectsPane
                      active={tab === "projects"}
                      projects={projects}
                      skillBase={skillBase}
                      skillSources={skillSources}
                      onSearchSkills={onSearchSkills}
                    />
                  )}
                  {id === "plugins" && <PluginsPane />}
                  {id === "mac" && <MacControlPane />}
                  {id === "browser" && <BrowserPane />}
                  {id === "vault" && <VaultPane />}
                  {id === "devices" && <DevicesPane />}
                  {id === "usage" && <UsagePane />}
                </>
              )}
            </section>
          ))}
        </div>
      </div>
    </SettingsProvider>
  );
};
