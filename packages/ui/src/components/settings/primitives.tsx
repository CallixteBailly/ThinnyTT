import React, {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type {
  AgentAvailability,
  AgentType,
  ByokProvidersPayload,
  ComputerUseStatus,
  AssistantProvider,
  LanguageCode,
  ModelsCatalogPayload,
  ThinnySettings,
  VoiceMode,
} from "@thinnytt/shared";
import { AGENT_LABELS, useLang, type TKey, type Translate } from "../../i18n";
import { str, type SettingsStringKey } from "../../settingsStrings";
import { ConsoleSelect, type ConsoleSelectOption } from "../ConsoleSelect";

/**
 * The parts every tab of the settings is built from, and what a tab reads and writes.
 *
 * A tab is a list of groups. A group is a faint heading over rows separated by a hairline, with
 * no box around them. A row is a label over a short description, and its control flush right, on
 * the track every control of the tab shares. Each change is saved at once: nothing waits for a
 * button at the foot of the page. A row may carry one line of its own under its description.
 */

/** What the daemon answered about the key of the assistant and the permissions of the Mac. */
export interface SettingsStatus {
  /** The models the daemon knows and the keys its environment carries; null until it answered. */
  catalog: ModelsCatalogPayload | null;
  /** True once a key of the assistant sits in the Keychain of the Mac. */
  assistantKeySaved: boolean;
  /** The permissions of the Mac for Computer Use; null until the daemon answered. */
  computerUse: ComputerUseStatus | null;
  /** The keys BYOK, one per provider, and never the keys themselves; null until the daemon answered. */
  byok: ByokProvidersPayload | null;
}

export interface SettingsBag {
  /** The settings as the console shows them: a change is applied here before the daemon answers. */
  settings: ThinnySettings;
  /** What the daemon found on this Mac about each agent. */
  agents: AgentAvailability[];
  /**
   * Changes settings at once. Answers true once the daemon kept them, false when it refused: the
   * setting then goes back to its saved value, and the page says so once above its tabs.
   */
  change: (patch: Partial<ThinnySettings>) => Promise<boolean>;
  status: SettingsStatus;
  setAssistantKeySaved: (saved: boolean) => void;
  setComputerUse: (status: ComputerUseStatus) => void;
  /** Says again what the keys BYOK are, once one was saved or cleared. */
  setByok: (payload: ByokProvidersPayload) => void;
}

const SettingsContext = createContext<SettingsBag | null>(null);

export const SettingsProvider = SettingsContext.Provider;

export function useSettings(): SettingsBag {
  const bag = useContext(SettingsContext);
  if (!bag) throw new Error("A tab of the settings renders inside SettingsProvider only");
  return bag;
}

/** The words of the settings page, in the language of the interface. */
export function useStr(): (key: SettingsStringKey, vars?: Record<string, string | number>) => string {
  const lang = useLang();
  return (key, vars) => str(lang, key, vars);
}

export interface DraftHandlers {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onBlur: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
}

/**
 * The text of a field between two saves. The text is typed at once and saved when the field loses
 * focus or receives Enter; Escape brings the saved text back. When the daemon refuses the save,
 * the field goes back to the saved text too.
 */
export function useDraft(
  saved: string,
  onSave: (next: string) => boolean | void | Promise<boolean | void>,
): DraftHandlers {
  const [draft, setDraft] = useState(saved);
  // The last text sent to the daemon: a text typed since then is never overwritten by an answer.
  const sent = useRef(saved);

  useEffect(() => {
    if (draft === sent.current) setDraft(saved);
  }, [saved, draft]);

  const commit = () => {
    if (draft === saved) return;
    sent.current = draft;
    void Promise.resolve(onSave(draft)).then((kept) => {
      if (kept === false) {
        sent.current = saved;
        setDraft(saved);
      }
    });
  };

  return {
    value: draft,
    onChange: (event) => setDraft(event.target.value),
    onBlur: commit,
    onKeyDown: (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        sent.current = saved;
        setDraft(saved);
      }
    },
  };
}

/**
 * What reads as a name rather than a word inside a sentence of the settings: a variable of the
 * environment in capitals, a tool of an assistant in snake_case. It is said in the mono type, on
 * a chip. Anything that is not a string, or a string without such a name, is returned as is.
 */
const IDENTIFIER = /([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|[a-z]+(?:_[a-z0-9]+)+)/;

export function withIdentifiers(text: ReactNode): ReactNode {
  if (typeof text !== "string" || !IDENTIFIER.test(text)) return text;
  // The captured names stand at the odd ranks of what split returns.
  return text.split(IDENTIFIER).map((piece, index) =>
    index % 2 === 1 ? (
      <code key={index} className="is-code">
        {piece}
      </code>
    ) : (
      piece
    ),
  );
}

/** A group of rows. Without a title, as in a tab that holds one group alone, the rows stand alone. */
export const SettingGroup: React.FC<{
  title?: ReactNode;
  /** A sentence under the heading, before the first row. */
  hint?: ReactNode;
  children: ReactNode;
}> = ({ title, hint, children }) => {
  const titleId = useId();
  if (!title) return <div className="set-rows">{children}</div>;
  return (
    <section className="set-group" aria-labelledby={titleId}>
      <h3 id={titleId} className="set-group-title">
        {title}
      </h3>
      {hint && <p className="set-group-hint">{withIdentifiers(hint)}</p>}
      <div className="set-rows">{children}</div>
    </section>
  );
};

/**
 * One setting: its label, what it does, and its control flush right. With `htmlFor`, the label
 * names the control and acts on it when clicked.
 */
export const SettingRow: React.FC<{
  /** The name of the setting. A row without one only says how something stands. */
  label?: ReactNode;
  /** A class for the element that carries the name, when it holds more than a text (a logo beside it). */
  labelClassName?: string;
  /** Fixes the id of the label, for a control outside this file that names itself through it. */
  labelId?: string;
  htmlFor?: string;
  description?: ReactNode;
  /** A quiet line under the description: the state of a service, the outcome of a command. */
  note?: ReactNode;
  /** True when the note must be announced each time it changes. It is then always in the page. */
  live?: boolean;
  /** A line of its own under the description, as wide as the text: what belongs to the row without being its words. */
  foot?: ReactNode;
  /** The control is a field with its buttons: the track widens. */
  wide?: boolean;
  children?: ReactNode;
}> = ({ label, labelClassName, labelId: givenLabelId, htmlFor, description, note, live = false, foot, wide = false, children }) => {
  const ownLabelId = useId();
  // The label carries an id only where a control names itself through it.
  const labelId = htmlFor || givenLabelId ? givenLabelId ?? ownLabelId : undefined;
  const classes = ["set-row", wide ? "is-wide" : ""].filter(Boolean).join(" ");
  const labelClass = ["set-row-label", labelClassName].filter(Boolean).join(" ");
  return (
    <div className={classes}>
      <div className="set-row-text">
        {label &&
          (htmlFor ? (
            <label className={labelClass} id={labelId} htmlFor={htmlFor}>
              {label}
            </label>
          ) : (
            <span className={labelClass} id={labelId}>
              {label}
            </span>
          ))}
        {description && <p className="set-row-desc">{withIdentifiers(description)}</p>}
        {(live || note) && (
          <p className="set-row-note" role={live ? "status" : undefined}>
            {withIdentifiers(note)}
          </p>
        )}
        {foot && <div className="set-row-foot">{foot}</div>}
      </div>
      <div className="set-row-control">{children}</div>
    </div>
  );
};

/** A row whose control is a switch. */
export const SwitchRow: React.FC<{
  id: string;
  label: ReactNode;
  description?: ReactNode;
  /** A quiet line under the description, as on any row. */
  note?: ReactNode;
  live?: boolean;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}> = ({ id, label, description, note, live = false, checked, disabled = false, onChange }) => (
  <SettingRow label={label} htmlFor={id} description={description} note={note} live={live}>
    <input
      id={id}
      className="switch"
      type="checkbox"
      role="switch"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  </SettingRow>
);

/** A row whose control is a text field, with its buttons after it. */
export const TextField: React.FC<{
  id: string;
  label: ReactNode;
  description?: ReactNode;
  value: string;
  /** Receives the text when the field loses focus or receives Enter, when the text changed. */
  onCommit: (next: string) => boolean | void | Promise<boolean | void>;
  placeholder?: string;
  type?: "text" | "password" | "url";
  maxLength?: number;
  autoComplete?: string;
  spellCheck?: boolean;
  /** The field carries an identifier (a command, the name of a model): the mono type. An address has it too. */
  mono?: boolean;
  actions?: ReactNode;
}> = ({
  id,
  label,
  description,
  value,
  onCommit,
  placeholder,
  type = "text",
  maxLength,
  autoComplete,
  spellCheck,
  mono = false,
  actions,
}) => {
  const draft = useDraft(value, onCommit);
  return (
    <SettingRow label={label} htmlFor={id} description={description} wide>
      <div className="set-control">
        <input
          id={id}
          className={`field${mono || type === "url" ? " is-code" : ""}`}
          type={type}
          value={draft.value}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete={autoComplete}
          spellCheck={spellCheck}
          onChange={draft.onChange}
          onBlur={draft.onBlur}
          onKeyDown={draft.onKeyDown}
        />
        {actions}
      </div>
    </SettingRow>
  );
};

/** A row whose control is the select of the console. The change is saved as soon as an option is picked. */
export const SelectRow: React.FC<{
  id: string;
  label: ReactNode;
  description?: ReactNode;
  value: string;
  options: readonly ConsoleSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}> = ({ id, label, description, value, options, onChange, disabled = false }) => {
  const labelId = useId();
  return (
    <SettingRow label={label} labelId={labelId} description={description}>
      <ConsoleSelect
        id={id}
        value={value}
        options={options}
        onChange={onChange}
        ariaLabelledBy={labelId}
        disabled={disabled}
      />
    </SettingRow>
  );
};

/** A value the reader cannot change here: the shortcut of the voice, a count. `isKey`: a combination of keys, read as a key. */
export const SettingValue: React.FC<{ children: ReactNode; isKey?: boolean }> = ({ children, isKey = false }) => (
  <span className={`set-value${isKey ? " is-key" : ""}`}>{children}</span>
);

/**
 * Content that takes the whole width of a row: a table, the buttons of a permission. Flush, the
 * content starts where the labels of the rows start: for a table, whose cells carry the padding.
 */
export const SettingBlock: React.FC<{ flush?: boolean; children: ReactNode }> = ({ flush = false, children }) => (
  <div className={`set-block${flush ? " is-flush" : ""}`}>{children}</div>
);

/**
 * What a setting keeps as a list: the chats a channel accepts, the accounts of a service, the
 * entries of the vault. It goes under the rows of its group, and each of its items is a row.
 */
export const SettingList: React.FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <ul className="set-facts" role="list" aria-label={label}>
    {children}
  </ul>
);

/** One item of a list: what it is on the left, its commands flush right. */
export const SettingItem: React.FC<{
  label: ReactNode;
  description?: ReactNode;
  /** The commands need more room than one or two short buttons. */
  wide?: boolean;
  children?: ReactNode;
}> = ({ label, description, wide = false, children }) => (
  <li className={`set-row${wide ? " is-wide" : ""}`}>
    <div className="set-row-text">
      <span className="set-row-label">{label}</span>
      {description && <p className="set-row-desc">{withIdentifiers(description)}</p>}
    </div>
    <div className="set-row-control">{children}</div>
  </li>
);

/** A sentence inside a block: an empty state, the outcome of a command. */
export const SettingNote: React.FC<{
  /** True when the sentence must be announced each time it changes. It is then always in the page. */
  live?: boolean;
  children: ReactNode;
}> = ({ live = false, children }) => (
  <p className="set-note" role={live ? "status" : undefined}>
    {withIdentifiers(children)}
  </p>
);

/* The choices of the settings that take one value among a few, in the order of the console. */

export const LANGUAGE_OPTIONS: ReadonlyArray<{ code: LanguageCode; labelKey: TKey }> = [
  { code: "fr", labelKey: "langFr" },
  { code: "en", labelKey: "langEn" },
  { code: "auto", labelKey: "langAuto" },
];

export const VOICE_MODE_OPTIONS: ReadonlyArray<{ mode: VoiceMode; labelKey: TKey }> = [
  { mode: "local", labelKey: "localVoice" },
  { mode: "qwen", labelKey: "qwenVoice" },
  { mode: "cloud", labelKey: "cloudVoice" },
];

export const AGENT_TYPES: readonly AgentType[] = ["thinny", "claude", "zcode", "hermes", "acp"];

/** How the console names an agent, the custom ACP agent included. */
export function agentLabel(type: AgentType, t: Translate): string {
  return type === "acp" ? t("acpCustomLabel") : AGENT_LABELS[type];
}

/**
 * Whether the provider of the assistant has no key to call its model with. Null says nothing is
 * known yet: the daemon has not answered.
 */
export function keyMissing(
  provider: AssistantProvider,
  catalog: ModelsCatalogPayload | null,
  keySaved: boolean,
): boolean | null {
  if (provider === "local-cli" || provider === "deterministic") return false;
  if (!catalog) return null;
  const env = catalog.configuredEnvKeys;
  if (provider === "anthropic") return !env.anthropic && !keySaved;
  if (provider === "openai") return !env.openai && !keySaved;
  if (provider === "openai-compatible") return !env.openaiCompatible && !keySaved;
  return !(env.anthropic || env.openaiCompatible) && !keySaved;
}
