import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { CommandInput, CommandRecord, HarnessItem, HookFireRecord, HookInput, HookRecord, ProjectRecord } from "@thinnytt/shared";
import { api, type ComposerCommand, type CustomCommandDescriptor } from "../../api";
import { useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { ConsoleSelect } from "../ConsoleSelect";
import { CommandEditor, HOOK_ACTION_LABELS, HOOK_EVENT_LABELS, HookEditor, hookActionText, type AutomationChoices } from "./AutomationEditors";
import { agentLabel, SettingGroup, SettingNote, SettingRow, SwitchRow, useSettings, useStr } from "./primitives";

interface Mutation {
  busy: boolean;
  onRemove: (id: string) => Promise<boolean>;
}

function useArmedRemoval(onRemove: Mutation["onRemove"]) {
  const [armed, setArmed] = useState("");
  return {
    armed,
    disarm: (event: MouseEvent) => {
      if (!(event.target as HTMLElement).closest("[data-automation-remove]")) setArmed("");
    },
    remove: (id: string) => {
      if (id !== armed) setArmed(id);
      else {
        setArmed("");
        void onRemove(id);
      }
    },
  };
}

export function HookHistory({ id, fires }: { id: string; fires?: readonly HookFireRecord[] }) {
  const s = useStr();
  const lang = useLang();
  return <div id={id} className="automation-history">
    {fires?.length === 0 && <SettingNote>{s("hookFiresEmpty")}</SettingNote>}
    {fires && fires.length > 0 && <ul aria-label={s("hookFiresOpen")}>
      {fires.map(({ id: fireId, event, outcome, createdAt }) => {
        const firstLine = outcome.output?.split(/\r?\n/, 1)[0];
        return <li key={fireId} className="automation-fire">
          <span>{s(HOOK_EVENT_LABELS[event])}</span>
          <span>{outcome.detail || s(outcome.ok ? "hookActionSucceeded" : "hookActionFailed")}</span>
          {outcome.exitCode != null && <span>{s("hookExitCode", { code: outcome.exitCode })}</span>}
          {firstLine && <code className="is-code automation-line" title={firstLine}>{firstLine}</code>}
          {outcome.output && outcome.output !== firstLine && <details className="automation-output">
            <summary>{s("hookOutput")}</summary>
            <pre className="is-code">{outcome.output}</pre>
          </details>}
          <time dateTime={createdAt}>{formatRelativeTime(createdAt, lang)}</time>
        </li>;
      })}
    </ul>}
  </div>;
}

export interface HooksViewProps extends Mutation {
  hooks: readonly HookRecord[];
  choices: AutomationChoices;
  fires: Readonly<Record<string, readonly HookFireRecord[]>>;
  hooksEnabled: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onUnfoldHook: (id: string) => void;
  onFoldHook?: () => void;
  onSave: (id: string | null, draft: HookInput) => Promise<boolean>;
}

export function HooksView({ hooks, choices, fires, hooksEnabled, busy, onToggleEnabled, onUnfoldHook, onFoldHook, onSave, onRemove }: HooksViewProps) {
  const s = useStr();
  const t = useT();
  const lang = useLang();
  const removal = useArmedRemoval(onRemove);
  const [editing, setEditing] = useState<HookRecord | "new" | null>(null);
  const [unfolded, setUnfolded] = useState("");
  const historyId = (id: string) => `automation-fires-${id}`;
  return <SettingGroup title={s("groupHooks")} hint={s("hooksHint")}>
    <SwitchRow id="set-hooks-enabled" label={s("hooksEnabledLabel")} description={s("hooksEnabledNote")}
      checked={hooksEnabled} disabled={busy} onChange={onToggleEnabled} />
    <div className="automation-list" onClickCapture={removal.disarm}>
      {hooks.length === 0 && <SettingNote>{s("hooksEmpty")}</SettingNote>}
      {hooks.map((hook) => {
        const project = choices.projects.find(({ id }) => id === hook.conditions.projectId);
        const facts = [
          project?.name,
          hook.conditions.agentType && agentLabel(hook.conditions.agentType, t),
          hook.conditions.summaryContains,
          hook.firedCount > 0 && s("hookFiredCount", { count: hook.firedCount }),
          hook.lastFiredAt && s("hookLastFired", { when: formatRelativeTime(hook.lastFiredAt, lang) }),
          !hook.enabled && s("commandOff"),
        ].filter(Boolean).join(" · ");
        const isOpen = unfolded === hook.id;
        const history = fires[hook.id];
        const description = <>{s(HOOK_EVENT_LABELS[hook.event])} · {s(HOOK_ACTION_LABELS[hook.action.kind])}
          {" "}<code className="is-code automation-line" title={hookActionText(hook.action)}>{hookActionText(hook.action).split(/\r?\n/, 1)[0]}</code>
        </>;
        return <div key={hook.id} className="automation-item">
          <SettingRow label={hook.name} description={description} note={facts} wide>
            <div className="automation-actions">
              <button type="button" className="mini-btn" disabled={busy} onClick={() => setEditing(hook)}>{s("hookEdit")}</button>
              <button type="button" className="mini-btn" aria-expanded={isOpen} aria-controls={isOpen ? historyId(hook.id) : undefined}
                disabled={busy} onClick={() => {
                  setUnfolded(isOpen ? "" : hook.id);
                  if (!isOpen) onUnfoldHook(hook.id);
                  else onFoldHook?.();
                }}>{s("hookFiresOpen")}</button>
              <button type="button" className="mini-btn" data-automation-remove disabled={busy} onClick={() => removal.remove(hook.id)}>
                {s(removal.armed === hook.id ? "hookRemoveArmed" : "hookRemove")}
              </button>
            </div>
          </SettingRow>
          {isOpen && <HookHistory id={historyId(hook.id)} fires={history} />}
          {editing !== "new" && editing?.id === hook.id && <HookEditor
            item={editing} choices={choices} busy={busy} onCancel={() => setEditing(null)}
            onSave={(draft) => void onSave(editing.id, draft).then((saved) => { if (saved) setEditing(null); })} />}
        </div>;
      })}
      <div className="automation-actions automation-footer">
        <button type="button" className="mini-btn" disabled={busy} onClick={() => setEditing("new")}>{s("hookNew")}</button>
      </div>
      {editing === "new" && <HookEditor choices={choices} busy={busy} onCancel={() => setEditing(null)}
        onSave={(draft) => void onSave(null, draft).then((saved) => { if (saved) setEditing(null); })} />}
    </div>
  </SettingGroup>;
}

export function importableCommands(items: readonly HarnessItem[], projectId: string | null = null): HarnessItem[] {
  return items.filter(({ path, kind, scope, tools }) => path && kind === "command" &&
    scope === (projectId ? "project" : "user") && (tools.includes("claude") || tools.includes("zcode")));
}

function isCustomCommand(command: ComposerCommand): command is CustomCommandDescriptor {
  return "custom" in command && command.custom;
}

export interface CommandsViewProps extends Mutation {
  choices: AutomationChoices;
  commands: readonly CommandRecord[];
  imports: readonly HarnessItem[] | null;
  onLoadImports: (projectId: string | null) => void;
  onImport: (path: string) => void;
  onSave: (id: string | null, draft: CommandInput) => Promise<boolean>;
  onToggle: (id: string, enabled: boolean) => void;
}

export function CommandsView({ choices, commands, imports, busy, onLoadImports, onImport, onSave, onRemove, onToggle }: CommandsViewProps) {
  const s = useStr();
  const t = useT();
  const removal = useArmedRemoval(onRemove);
  const [editing, setEditing] = useState<CommandRecord | "new" | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importProject, setImportProject] = useState("");
  return <SettingGroup title={s("groupCommands")} hint={s("commandsHint")}>
    <div className="automation-list" onClickCapture={removal.disarm}>
      {commands.length === 0 && <SettingNote>{s("commandsEmpty")}</SettingNote>}
      {commands.map((command) => {
        const project = choices.projects.find(({ id }) => id === command.projectId);
        const specialist = choices.specialists.find(({ id }) => id === command.specialistId);
        const importedTool = command.createdFrom?.startsWith("claude:") ? "Claude Code"
          : command.createdFrom?.startsWith("zcode:") ? "ZCode" : null;
        const facts = [
          project?.name ?? command.projectId ?? s("commandEverywhere"),
          command.agentType && agentLabel(command.agentType, t),
          specialist?.name,
          !command.enabled && s("commandOff"),
          importedTool && s("commandImported", { tool: importedTool }),
        ].filter(Boolean).join(" · ");
        return <div className="automation-item" key={command.id}>
          <SettingRow label={<code className="is-code">/{command.name}</code>} description={command.description} note={facts} wide>
            <div className="automation-actions">
              <input className="switch" type="checkbox" role="switch" checked={command.enabled}
                aria-label={s("commandSwitch", { name: command.name })} disabled={busy}
                onChange={(event) => onToggle(command.id, event.target.checked)} />
              <button type="button" className="mini-btn" disabled={busy} onClick={() => setEditing(command)}>{s("commandEdit")}</button>
              <button type="button" className="mini-btn" data-automation-remove disabled={busy} onClick={() => removal.remove(command.id)}>
                {s(removal.armed === command.id ? "commandRemoveArmed" : "commandRemove")}
              </button>
            </div>
          </SettingRow>
          {editing !== "new" && editing?.id === command.id && <CommandEditor
            item={editing} choices={choices} busy={busy} onCancel={() => setEditing(null)}
            onSave={(draft) => void onSave(editing.id, draft).then((saved) => { if (saved) setEditing(null); })} />}
        </div>;
      })}
      <div className="automation-actions automation-footer">
        <button type="button" className="mini-btn" disabled={busy} onClick={() => setEditing("new")}>{s("commandNew")}</button>
        <button type="button" className="mini-btn" disabled={busy} aria-expanded={importOpen} onClick={() => {
          if (!importOpen) onLoadImports(importProject || null);
          setImportOpen(!importOpen);
        }}>{s("commandImportOpen")}</button>
      </div>
      {editing === "new" && <CommandEditor choices={choices} busy={busy} onCancel={() => setEditing(null)}
        onSave={(draft) => void onSave(null, draft).then((saved) => { if (saved) setEditing(null); })} />}
      {importOpen && choices.projects.length > 0 && <div className="automation-import-scope">
        <span>{s("commandImportScope")}</span>
        <ConsoleSelect value={importProject} disabled={busy} ariaLabel={s("commandImportScope")}
          options={[{ value: "", label: s("commandImportAccount") },
            ...choices.projects.map(({ id, name }) => ({ value: id, label: name }))]}
          onChange={(selected) => {
            setImportProject(selected);
            onLoadImports(selected || null);
          }} />
      </div>}
      {importOpen && imports?.length === 0 && <SettingNote>{s("commandImportEmpty")}</SettingNote>}
      {importOpen && imports?.map((item) => <SettingRow key={item.path}
        label={<code className="is-code">/{item.name}</code>}
        description={item.description} note={item.tools.includes("claude") ? "Claude Code" : "ZCode"}>
        <button type="button" className="mini-btn" disabled={busy} onClick={() => onImport(item.path)}>{s("commandImport")}</button>
      </SettingRow>)}
    </div>
  </SettingGroup>;
}

export function AutomationsPane({ projects, commandCatalog, hookRevision = 0, active: visible = true }: {
  projects: readonly ProjectRecord[];
  commandCatalog?: readonly ComposerCommand[];
  hookRevision?: number;
  active?: boolean;
}) {
  const s = useStr();
  const { settings, change } = useSettings();
  const [hooks, setHooks] = useState<HookRecord[]>([]);
  const [commands, setCommands] = useState<CommandRecord[]>([]);
  const [specialists, setSpecialists] = useState<AutomationChoices["specialists"]>([]);
  const [imports, setImports] = useState<HarnessItem[] | null>(null);
  const [fires, setFires] = useState<Record<string, readonly HookFireRecord[]>>({});
  const [openHookId, setOpenHookId] = useState<string | null>(null);
  const [failure, setFailure] = useState("");
  const [loadFailure, setLoadFailure] = useState({ hooks: false, commands: false });
  const [historyFailed, setHistoryFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    void api.listHooks().then(({ hooks }) => {
      if (!active) return;
      setHooks(hooks);
      setLoadFailure((state) => ({ ...state, hooks: false }));
      setOpenHookId((id) => id && !hooks.some((hook) => hook.id === id) ? null : id);
    },
      () => { if (active) setLoadFailure((state) => ({ ...state, hooks: true })); });
    return () => { active = false; };
  }, [hookRevision, visible]);

  useEffect(() => {
    let active = true;
    void api.getSpecialists().then((response) => { if (active) setSpecialists(response.specialists.filter((item) => item.state !== "retired")); },
      () => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setHistoryFailed(false);
    if (!visible || !openHookId) return;
    let active = true;
    void api.getHook(openHookId).then((response) => {
      if (!active) return;
      setFires((state) => ({ ...state, [openHookId]: response.fires }));
    }, () => { if (active) setHistoryFailed(true); });
    return () => { active = false; };
  }, [hookRevision, openHookId, visible]);

  useEffect(() => {
    if (commandCatalog) {
      setCommands(commandCatalog.filter(isCustomCommand));
      return;
    }
    let active = true;
    void api.listCommands().then((rows) => { if (active) setCommands(rows.filter(isCustomCommand)); },
      () => { if (active) setLoadFailure((state) => ({ ...state, commands: true })); });
    return () => { active = false; };
  }, [commandCatalog]);

  const run = async (action: () => Promise<void>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setFailure("");
    try {
      await action();
      return true;
    } catch (error) {
      setFailure(error instanceof TypeError ? s("saveFailed") : error instanceof Error ? error.message : s("saveFailed"));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const choices = { projects, specialists };
  const keepHook = (hook: HookRecord) => setHooks((rows) => rows.some(({ id }) => id === hook.id)
    ? rows.map((row) => row.id === hook.id ? hook : row)
    : [...rows, hook]);
  const keepCommand = (command: CommandRecord) => setCommands((rows) => rows.some(({ id }) => id === command.id)
    ? rows.map((row) => row.id === command.id ? command : row)
    : [...rows, command]);

  return <>
    {failure && <p className="set-note t-error" role="alert">{failure}</p>}
    {loadFailure.hooks && <p className="set-note t-error" role="alert">{s("hooksFailure")}</p>}
    {historyFailed && <p className="set-note t-error" role="alert">{s("hookHistoryFailure")}</p>}
    <HooksView
      hooks={hooks} choices={choices} fires={fires} hooksEnabled={Boolean(settings.hooksEnabled)} busy={busy}
      onToggleEnabled={(enabled) => { void change({ hooksEnabled: enabled }); }}
      onUnfoldHook={setOpenHookId}
      onFoldHook={() => setOpenHookId(null)}
      onSave={(id, input) => run(async () => {
        const response = id ? await api.updateHook(id, input) : await api.createHook(input);
        keepHook(response.hook);
      })}
      onRemove={(id) => run(async () => {
        await api.deleteHook(id);
        setHooks((rows) => rows.filter((item) => item.id !== id));
      })}
    />
    {loadFailure.commands && <p className="set-note t-error" role="alert">{s("commandsFailure")}</p>}
    <CommandsView
      choices={choices} commands={commands} imports={imports} busy={busy}
      onLoadImports={(projectId) => void run(async () => {
        setImports(null);
        const { inventory } = await api.getHarness(projectId);
        setImports(importableCommands(inventory.items, projectId));
      })}
      onImport={(path) => void run(async () => {
        keepCommand((await api.importCommand(path)).command);
        setImports((items) => items?.filter((item) => item.path !== path) ?? null);
      })}
      onToggle={(id, enabled) => void run(async () => {
        keepCommand((await api.updateCommand(id, { enabled })).command);
      })}
      onSave={(id, input) => run(async () => {
        const response = id ? await api.updateCommand(id, input) : await api.createCommand(input);
        keepCommand(response.command);
      })}
      onRemove={(id) => run(async () => {
        await api.deleteCommand(id);
        setCommands((rows) => rows.filter((item) => item.id !== id));
      })}
    />
  </>;
}
