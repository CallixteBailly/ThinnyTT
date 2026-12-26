import React, { useEffect, useRef, useState, type ReactNode } from "react";
import {
  CRAFT_FOR_AGENTS_MAX,
  CRAFT_ROOTS_MAX,
  CRAFT_SESSION_TOOL_MAX,
  type CraftAppStatus,
  type CraftHelperSource,
  type CraftInstallCode,
  type CraftInstallProgress,
  type CraftStatus,
  type ThinnySettings,
} from "@thinnytt/shared";
import { api, openExternalUrl } from "../../api";
import { useLang, type UiLang } from "../../i18n";
import { itr, type IntKey } from "../../integrationsStrings";
import { logoInitial } from "./OpenConnectorLogo";
import { SettingGroup, SettingItem, SettingList, SettingRow, SwitchRow, useSettings } from "./primitives";
import { PathText, tildePath, withSlashBreaks } from "../PathText";

/**
 * The group ArtCraft on the page Plugins: the folders the apps may touch, the switch of the tools
 * that modify, and the eighteen apps in the order of the site. A row says where its app stands
 * and what it found, and offers what can be done from here: install the helper, ask it its
 * handshake, open the app, name the path of a helper placed elsewhere, lend the app to the
 * sessions. Every action stands in view; none is a tool of the assistant.
 *
 * In the French console the helper of an app is called « le pilote »: « l'assistant » names
 * Thinny, and the two would read as one.
 */

/** What a row offers, by the state of its app. */
export interface CraftRowActions {
  install: boolean;
  remove: boolean;
  verify: boolean;
  open: boolean;
  page: boolean;
  /** `give`: the field that names a helper placed elsewhere. `forget`: the path the owner gave goes. */
  path: "give" | "forget" | null;
  /** The switch that lends the app to the sessions of the built-in agent. */
  sessions: boolean;
}

export function craftRowActions(app: CraftAppStatus, supported: boolean): CraftRowActions {
  const hasHelper = app.helper !== null;
  return {
    // The helper is installed where none stands, or where the one that stands was refused.
    install: supported && (!hasHelper || app.state === "failed"),
    // ThinnyTT removes what it installed, and that alone.
    remove: app.installed && hasHelper,
    // The handshake is asked of any helper that stands.
    verify: hasHelper,
    open: app.bundle !== null,
    // The page of the app is the way to it where neither the app nor its helper stands.
    page: !hasHelper,
    path: hasHelper && !app.installed ? (app.helperSource === "owner" ? "forget" : "give") : null,
    // An app too large does not ride with a session: the chat alone reaches it.
    sessions: app.state === "ready" && (app.tools ?? 0) <= CRAFT_SESSION_TOOL_MAX,
  };
}

/** True while an install runs: its row says how far it is. */
export function craftInstallInFlight(progress: CraftInstallProgress | null): boolean {
  return progress !== null && "received" in progress;
}

/** True while any install runs: the status is then read again every second. */
export function craftInstalling(status: CraftStatus | null): boolean {
  return Boolean(status && status.apps.some((app) => craftInstallInFlight(app.install)));
}

/** A count as the console writes the others, in the language of the page. */
function count(lang: UiLang, value: number, digits = 0): string {
  return value.toLocaleString(lang === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: digits });
}

const SIZE_UNITS = { fr: ["octets", "Ko", "Mo", "Go"], en: ["bytes", "KB", "MB", "GB"] } as const;

/**
 * A size in bytes as it reads at a glance: octets, then Ko, Mo and Go, rounded to one decimal at
 * most and shown without it when it counts for nothing (83,3 Mo, then 169 Mo). The number of
 * bytes of an archive told how far a download was, and nobody read it.
 */
export function craftSize(lang: UiLang, bytes: number): string {
  const units = SIZE_UNITS[lang];
  let unit = 0;
  let value = bytes;
  while (unit < units.length - 1 && value >= 1024) {
    unit += 1;
    value /= 1024;
  }
  let name: string = units[unit]!;
  if (unit === 0) name = lang === "fr" ? (value > 1 ? "octets" : "octet") : value === 1 ? "byte" : "bytes";
  return `${count(lang, value, unit > 0 ? 1 : 0)} ${name}`;
}

/** Why an install stopped, in the words of the console: each code its own way. The daemon says the cause beside. */
export function craftCodeLine(lang: UiLang, code: CraftInstallCode): string {
  return itr(lang, `craftCode_${code}` as IntKey);
}

/** What the row of an app says of its install: the step it is on and how far it is, or why it stopped. */
export function craftPhaseLine(lang: UiLang, progress: CraftInstallProgress): string {
  if (progress.phase === "resolve") return itr(lang, "craftPhaseResolve");
  if (progress.phase === "download") {
    return progress.total === null
      ? itr(lang, "craftPhaseDownloadUnknown", { received: craftSize(lang, progress.received) })
      : itr(lang, "craftPhaseDownload", { received: craftSize(lang, progress.received), total: craftSize(lang, progress.total) });
  }
  if (progress.phase === "verify") return itr(lang, "craftPhaseVerify");
  if (progress.phase === "extract") return itr(lang, "craftPhaseExtract");
  if (progress.phase === "check") return itr(lang, "craftPhaseCheck");
  // The steps in flight share one type: the two ways an install ends are told apart by name.
  if (progress.phase === "failed") return itr(lang, "craftPhaseFailed", { reason: craftCodeLine(lang, progress.code) });
  return itr(lang, "craftPhaseDone");
}

/** The line that counts the apps that are ready, and names them. */
export function craftReadyLine(lang: UiLang, status: CraftStatus): string {
  const ready = status.apps.filter((app) => app.state === "ready");
  if (ready.length === 0) return itr(lang, "craftReadyNone");
  return itr(lang, ready.length === 1 ? "craftReadyOne" : "craftReadyMany", {
    count: ready.length,
    names: ready.map((app) => app.name).join(", "),
  });
}

/** Whether a folder can be named: an absolute path, or one that starts with `~`. */
export function isCraftFolder(path: string): boolean {
  const trimmed = path.trim();
  return trimmed.startsWith("/") || trimmed === "~" || trimmed.startsWith("~/");
}

/**
 * A sentence of the group that names a folder the owner gave: the folder reads as the path of a
 * row does, in the mono type, the folder of the user as a tilde, whole in its tooltip, and it
 * wraps after its slashes. The sentence comes whole from its words: the folder is found in it
 * wherever its words put it, and a sentence that names another is left as it is.
 */
export function craftPathInWords(sentence: string, path: string): ReactNode {
  const at = path ? sentence.indexOf(path) : -1;
  if (at < 0) return sentence;
  return (
    <>
      {sentence.slice(0, at)}
      <span className="is-code" title={path}>
        <PathText value={tildePath(path)} />
      </span>
      {sentence.slice(at + path.length)}
    </>
  );
}

/** The folders with one more. The same list when it is already there; null when the path is no folder or the list is full. */
export function craftRootsAdded(roots: readonly string[], typed: string): string[] | null {
  const path = typed.trim();
  if (!isCraftFolder(path) || roots.length >= CRAFT_ROOTS_MAX) return null;
  return roots.includes(path) ? [...roots] : [...roots, path];
}

export function craftRootsRemoved(roots: readonly string[], path: string): string[] {
  return roots.filter((root) => root !== path);
}

/** The category of an app, in the words of the console; the one of the catalog for an app it has no words for. */
export function craftCategory(lang: UiLang, app: Pick<CraftAppStatus, "id" | "category">): string {
  const key = `craftCategory_${app.id.replace(/-/g, "_")}` as IntKey;
  const said = itr(lang, key);
  return said === key ? app.category : said;
}

/** The dot and the tone of each state, and its word. */
const STATE: Record<CraftAppStatus["state"], { dot: string; tone: string; word: IntKey }> = {
  missing: { dot: "dot-idle", tone: "t-idle", word: "craftStateMissing" },
  app_only: { dot: "dot-idle", tone: "t-idle", word: "craftStateAppOnly" },
  found: { dot: "dot-running", tone: "t-running", word: "craftStateFound" },
  ready: { dot: "dot-completed", tone: "t-completed", word: "craftStateReady" },
  failed: { dot: "dot-error", tone: "t-error", word: "craftStateFailed" },
};

interface CraftAppRowProps {
  app: CraftAppStatus;
  supported: boolean;
  /** Whether the owner lent this app to the sessions, and how many are lent in all. */
  lent: boolean;
  lentCount: number;
  busy: boolean;
  /** True when the field that names the helper is open on this row. */
  pathOpen: boolean;
  pathValue: string;
  note: ReactNode;
  onInstall: () => void;
  onRemove: () => void;
  onVerify: () => void;
  onOpen: () => void;
  onPathToggle: () => void;
  onPathChange: (value: string) => void;
  onPathSave: () => void;
  onPathForget: () => void;
  onSessions: (lent: boolean) => void;
}

/** Where the helper found stands, in the words of the console. */
const SOURCE: Record<CraftHelperSource, IntKey> = {
  installed: "craftSourceInstalled",
  owner: "craftSourceOwner",
  bundle: "craftSourceBundle",
  tools: "craftSourceTools",
  path: "craftSourcePath",
};

/** One app of ArtCraft: its chip, its name, the word of its state, its facts, and its actions. */
export const CraftAppRow: React.FC<CraftAppRowProps> = ({
  app,
  supported,
  lent,
  lentCount,
  busy,
  pathOpen,
  pathValue,
  note,
  onInstall,
  onRemove,
  onVerify,
  onOpen,
  onPathToggle,
  onPathChange,
  onPathSave,
  onPathForget,
  onSessions,
}) => {
  const lang = useLang();
  const actions = craftRowActions(app, supported);
  const running = craftInstallInFlight(app.install);
  // Nothing is asked of the row while its install runs.
  const waiting = busy || running;
  const state = STATE[app.state];
  const name = app.name;
  const fieldId = `set-artcraft-path-${app.id}`;
  const sessionsId = `set-artcraft-sessions-${app.id}`;
  const tooMany = app.tools !== null && app.tools > CRAFT_SESSION_TOOL_MAX;
  const facts = [
    craftCategory(lang, app),
    app.version !== null && app.tools !== null
      ? tooMany
        ? itr(lang, "craftTooManyTools", { count: app.tools })
        : itr(lang, app.tools === 1 ? "craftFactsOne" : "craftFactsMany", { version: app.version, count: app.tools })
      : "",
    app.helperSource ? itr(lang, SOURCE[app.helperSource]) : "",
  ].filter(Boolean);
  // Where the helper or the app stands: a path as a line of the console reads it (PathText), in
  // the mono type, whole in its tooltip. It wraps after its slashes, since it holds no space and
  // can be longer than the page is wide.
  const place = app.helper ? (
    <>
      {itr(lang, "craftHelperAt", { path: "" }).trimEnd()}{" "}
      <span className="is-code" title={app.helper}>
        <PathText value={tildePath(app.helper)} />
      </span>
    </>
  ) : app.bundle ? (
    <>
      {itr(lang, "craftAppAt", { path: "" }).trimEnd()}{" "}
      <span className="is-code" title={app.bundle}>
        <PathText value={tildePath(app.bundle)} />
      </span>
    </>
  ) : null;
  const sessionsLocked = !lent && lentCount >= CRAFT_FOR_AGENTS_MAX;
  return (
    <SettingRow
      labelClassName="oc-service-head"
      label={
        <>
          <span className="oc-logo oc-logo-initial" aria-hidden="true">
            {logoInitial(name)}
          </span>
          {name}
          <span className="craft-state">
            <span className={`dot ${state.dot}`} aria-hidden="true" />
            <span className={state.tone}>{itr(lang, state.word)}</span>
          </span>
        </>
      }
      description={
        <>
          {facts.length > 0 && <span>{facts.join(", ")}</span>}
          {place && (
            <>
              <br />
              {place}
            </>
          )}
        </>
      }
      note={note}
      live
      wide={pathOpen}
      foot={
        pathOpen && (
          <div className="set-control">
            <input
              id={fieldId}
              className="field is-code"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={pathValue}
              placeholder={itr(lang, "craftPathPlaceholder")}
              onChange={(event) => onPathChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && pathValue.trim() && !busy) {
                  event.preventDefault();
                  onPathSave();
                }
              }}
            />
            <button type="button" className="btn btn-sm" disabled={busy || pathValue.trim().length === 0} onClick={onPathSave}>
              {itr(lang, "craftPathSave")}
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={onPathToggle}>
              {itr(lang, "craftPathHide")}
            </button>
          </div>
        )
      }
    >
      {actions.install && (
        <button type="button" className="btn btn-sm" disabled={waiting} aria-label={itr(lang, "craftInstallNamed", { app: name })} onClick={onInstall}>
          {itr(lang, "craftInstall")}
        </button>
      )}
      {actions.verify && (
        <button type="button" className="btn btn-sm" disabled={waiting} aria-label={itr(lang, "craftVerifyNamed", { app: name })} onClick={onVerify}>
          {itr(lang, "craftVerify")}
        </button>
      )}
      {actions.remove && (
        <button type="button" className="btn btn-sm" disabled={waiting} aria-label={itr(lang, "craftRemoveNamed", { app: name })} onClick={onRemove}>
          {itr(lang, "craftRemove")}
        </button>
      )}
      {actions.open && (
        <button type="button" className="btn btn-sm" disabled={busy} aria-label={itr(lang, "craftOpenNamed", { app: name })} onClick={onOpen}>
          {itr(lang, "craftOpen")}
        </button>
      )}
      {actions.page && app.page && (
        <button
          type="button"
          className="btn btn-sm"
          aria-label={itr(lang, "craftPageNamed", { app: name })}
          onClick={() => openExternalUrl(app.page)}
        >
          {itr(lang, "craftPage")}
        </button>
      )}
      {actions.path === "give" && (
        <button type="button" className="btn btn-sm" disabled={busy} aria-label={itr(lang, "craftPathGiveNamed", { app: name })} onClick={onPathToggle}>
          {itr(lang, pathOpen ? "craftPathHide" : "craftPathGive")}
        </button>
      )}
      {actions.path === "forget" && (
        <button type="button" className="btn btn-sm" disabled={busy} aria-label={itr(lang, "craftPathForgetNamed", { app: name })} onClick={onPathForget}>
          {itr(lang, "craftPathForget")}
        </button>
      )}
      {actions.sessions && (
        <label className="craft-sessions" htmlFor={sessionsId}>
          <input
            id={sessionsId}
            className="switch"
            type="checkbox"
            role="switch"
            checked={lent}
            disabled={busy || sessionsLocked}
            onChange={(event) => onSessions(event.target.checked)}
          />
          <span>{itr(lang, "craftSessionsLabel")}</span>
        </label>
      )}
    </SettingRow>
  );
};

export interface ArtCraftGroupBodyProps {
  /** What the daemon says of ArtCraft; null until it answered. */
  status: CraftStatus | null;
  /** The paths of the helpers the owner gave, by app. */
  cliPaths: Record<string, string>;
  busy: boolean;
  /** The outcome of the last command, in the row it belongs to. */
  noticeOf: (area: string) => string;
  onInstall: (id: string) => void;
  onRemove: (id: string) => void;
  onVerify: (id: string) => void;
  onOpen: (id: string) => void;
  /** Changes a setting of ArtCraft. False when the daemon refused it. */
  change: (patch: Partial<ThinnySettings>) => Promise<boolean>;
}

/** The rows of the group, with the status of ArtCraft given from outside. */
export const ArtCraftGroupBody: React.FC<ArtCraftGroupBodyProps> = ({ status, cliPaths, busy, noticeOf, onInstall, onRemove, onVerify, onOpen, change }) => {
  const lang = useLang();
  const [rootValue, setRootValue] = useState("");
  const [rootNote, setRootNote] = useState<ReactNode>("");
  const [pathFor, setPathFor] = useState<string | null>(null);
  const [pathValue, setPathValue] = useState("");
  const [pathNote, setPathNote] = useState<string | null>(null);
  const [mutatingNote, setMutatingNote] = useState("");

  const addRoot = async () => {
    const roots = craftRootsAdded(status?.roots ?? [], rootValue);
    if (!roots) {
      setRootNote(itr(lang, isCraftFolder(rootValue) ? "craftRootsFull" : "craftRootsRefused"));
      return;
    }
    const added = rootValue.trim();
    setRootValue("");
    setRootNote((await change({ artcraftRoots: roots })) ? craftPathInWords(itr(lang, "craftRootsAdded", { path: added }), added) : itr(lang, "actionFailed"));
  };

  const removeRoot = async (path: string) => {
    await change({ artcraftRoots: craftRootsRemoved(status?.roots ?? [], path) });
    setRootNote(craftPathInWords(itr(lang, "craftRootsRemoved", { path }), path));
  };

  const setMutating = async (allowed: boolean) => {
    setMutatingNote((await change({ artcraftMutatingAllowed: allowed })) ? itr(lang, "craftMutatingSaved") : itr(lang, "actionFailed"));
  };

  const setSessions = async (app: CraftAppStatus, lent: boolean) => {
    const current = status?.forAgents ?? [];
    const next = lent ? [...current, app.id] : current.filter((id) => id !== app.id);
    await change({ artcraftForAgents: next });
  };

  const togglePath = (app: CraftAppStatus) => {
    setPathFor((current) => (current === app.id ? null : app.id));
    setPathValue("");
    setPathNote(null);
  };

  const savePath = async (app: CraftAppStatus) => {
    const path = pathValue.trim();
    if (!isCraftFolder(path)) {
      setPathNote(itr(lang, "craftPathRefused"));
      return;
    }
    await change({ artcraftCliPaths: { ...cliPaths, [app.id]: path } });
    setPathFor(null);
    setPathValue("");
    // Whether a helper stands there is what the daemon then says of the app: the row shows it.
  };

  const forgetPath = async (app: CraftAppStatus) => {
    const rest = { ...cliPaths };
    delete rest[app.id];
    await change({ artcraftCliPaths: rest });
  };

  const lentCount = status?.forAgents.length ?? 0;

  return (
    <SettingGroup title="ArtCraft" hint={itr(lang, "craftHint")}>
      <SettingRow description={itr(lang, "craftLead")} note={status ? craftReadyLine(lang, status) : itr(lang, "craftReading")} live />
      <SettingRow
        label={itr(lang, "craftRootsLabel")}
        htmlFor="set-artcraft-root"
        description={status ? craftPathInWords(itr(lang, "craftRootsHint", { path: status.defaultRoot }), status.defaultRoot) : undefined}
        note={rootNote}
        live
        wide
      >
        <div className="set-control">
          <input
            id="set-artcraft-root"
            className="field is-code"
            type="text"
            autoComplete="off"
            spellCheck={false}
            disabled={!status}
            value={rootValue}
            placeholder={itr(lang, "craftRootPlaceholder")}
            onChange={(event) => setRootValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && rootValue.trim() && !busy) {
                event.preventDefault();
                void addRoot();
              }
            }}
          />
          <button type="button" className="btn btn-sm" disabled={busy || !status || rootValue.trim().length === 0} onClick={() => void addRoot()}>
            {itr(lang, "craftRootsSave")}
          </button>
        </div>
      </SettingRow>
      {status && status.roots.length > 0 && (
        <SettingList label={itr(lang, "craftRootsLabel")}>
          {status.roots.map((path) => (
            <SettingItem key={path} label={<span className="craft-path" title={path}><PathText value={tildePath(path)} /></span>}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                aria-label={itr(lang, "craftRootRemoveNamed", { path })}
                onClick={() => void removeRoot(path)}
              >
                {itr(lang, "remove")}
              </button>
            </SettingItem>
          ))}
        </SettingList>
      )}
      <SwitchRow
        id="set-artcraft-mutating"
        label={itr(lang, "craftMutatingLabel")}
        description={itr(lang, "craftMutatingHint")}
        note={mutatingNote || noticeOf("mutating")}
        live
        checked={Boolean(status?.mutatingAllowed)}
        disabled={busy || !status}
        onChange={(checked) => void setMutating(checked)}
      />
      {status &&
        status.apps.map((app) => {
          const pathOpen = pathFor === app.id;
          const running = craftInstallInFlight(app.install);
          const install = app.install;
          const givenPath = cliPaths[app.id];
          const sessionsLocked = !status.forAgents.includes(app.id) && lentCount >= CRAFT_FOR_AGENTS_MAX;
          // What the row says under its facts: its install, then why its helper was refused, then
          // what the daemon or the last command said. A cause is the daemon's, and can carry a
          // path: it breaks after its slashes. A folder the owner gave reads in the mono type.
          const note: ReactNode = running
            ? craftPhaseLine(lang, install!)
            : install?.phase === "failed"
              ? withSlashBreaks(`${craftPhaseLine(lang, install)} ${install.error}`.trim())
              : install?.phase === "done"
                ? itr(lang, "craftPhaseDone")
                : givenPath && !app.helper
                  ? craftPathInWords(itr(lang, "craftPathNotRunnable", { path: givenPath }), givenPath)
                  : app.state === "failed" && app.error
                    ? withSlashBreaks(itr(lang, "craftRefused", { reason: app.error }))
                    : !status.supported && !app.helper
                      ? itr(lang, "craftUnsupported")
                      : sessionsLocked
                        ? itr(lang, "craftSessionsFull")
                        : (pathNote ?? "") || noticeOf(app.id);
          return (
            <CraftAppRow
              key={app.id}
              app={app}
              supported={status.supported}
              lent={status.forAgents.includes(app.id)}
              lentCount={lentCount}
              busy={busy}
              pathOpen={pathOpen}
              pathValue={pathValue}
              note={note}
              onInstall={() => onInstall(app.id)}
              onRemove={() => onRemove(app.id)}
              onVerify={() => onVerify(app.id)}
              onOpen={() => onOpen(app.id)}
              onPathToggle={() => togglePath(app)}
              onPathChange={setPathValue}
              onPathSave={() => void savePath(app)}
              onPathForget={() => void forgetPath(app)}
              onSessions={(lent) => void setSessions(app, lent)}
            />
          );
        })}
    </SettingGroup>
  );
};

/**
 * The group as the page Plugins shows it: the status is read when it opens, again every second
 * while an install runs, and after each command. The settings go to the daemon at once, through
 * the bag of the settings; a change of ArtCraft is followed by a reading of its status.
 */
export const ArtCraftGroup: React.FC = () => {
  const { change, settings } = useSettings();
  const lang = useLang();
  const [status, setStatus] = useState<CraftStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ area: string; text: string } | null>(null);
  const alive = useRef(true);

  const reload = async (): Promise<void> => {
    const read = await api.craftStatus();
    if (alive.current) setStatus(read);
  };

  useEffect(() => {
    alive.current = true;
    api.craftStatus().then(
      (read) => {
        if (alive.current) setStatus(read);
      },
      () => undefined,
    );
    return () => {
      alive.current = false;
    };
  }, []);

  // An install in flight is read again every second until it ends. A daemon out of reach is
  // read again a second later: the reading never fails the page.
  const installing = craftInstalling(status);
  useEffect(() => {
    if (!installing) return;
    const timer = setInterval(() => void reload().catch(() => undefined), 1000);
    return () => clearInterval(timer);
    // The reading reads the status of the moment, not the one the effect was started in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installing]);

  const failureText = (error: unknown): string => {
    // What the daemon named by its code, in the words of the settings.
    const failure = error as { code?: unknown; message?: unknown } | null;
    const message = typeof failure?.message === "string" && failure.message ? failure.message : itr(lang, "actionFailed");
    const code = failure?.code;
    if (code === "craft_no_bundle") return itr(lang, "craftNoBundle");
    if (code === "craft_not_found") return itr(lang, "craftNotFound");
    if (code === "craft_open_failed") return itr(lang, "craftOpenFailed", { reason: message });
    return message;
  };

  const run = async (area: string, action: () => Promise<string | void>) => {
    setBusy(true);
    setNotice(null);
    try {
      const text = await action();
      if (text) setNotice({ area, text });
    } catch (error) {
      setNotice({ area, text: failureText(error) });
    } finally {
      setBusy(false);
    }
  };

  // What the daemon answered of a row is shown at once: an install says its phase from its first answer.
  const patchRow = (row: CraftAppStatus) =>
    setStatus((previous) => (previous ? { ...previous, apps: previous.apps.map((app) => (app.id === row.id ? row : app)) } : previous));

  const install = (id: string) => run(id, async () => {
    patchRow(await api.installCraftHelper(id));
  });
  const remove = (id: string) => run(id, async () => {
    const row = await api.removeCraftHelper(id);
    patchRow(row);
    return itr(lang, "craftRemovedDone", { app: row.name });
  });
  const verify = (id: string) => run(id, async () => {
    const row = await api.verifyCraftApp(id);
    patchRow(row);
    // A helper that refused says its cause on its row.
    return row.state === "failed" ? undefined : itr(lang, "craftVerifiedDone");
  });
  const open = (id: string) => run(id, async () => {
    await api.openCraftApp(id);
  });
  const changeAndRead = async (patch: Partial<ThinnySettings>): Promise<boolean> => {
    const kept = await change(patch);
    await reload().catch(() => undefined);
    return kept;
  };

  return (
    <ArtCraftGroupBody
      status={status}
      cliPaths={settings.artcraftCliPaths}
      busy={busy}
      noticeOf={(area) => (notice?.area === area ? notice.text : "")}
      onInstall={install}
      onRemove={remove}
      onVerify={verify}
      onOpen={open}
      change={changeAndRead}
    />
  );
};
