import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BaseSkill, WorkStage } from "@thinnytt/shared";
import type { SessionCommandDescriptor } from "../../api";
import { IconSend, IconStop } from "../Icons";
import { useT, type TKey } from "../../i18n";
import { commandMatches, looksLikeCommand, previewCommand } from "./commands";
import { SkillBar } from "./SkillBar";

/** The field grows with its text up to this many rows, then scrolls. */
const MAX_ROWS_PX = 144;

const USAGE_KEYS: Record<string, TKey> = {
  goal: "cmdGoalUsage",
  retry: "cmdRetryUsage",
  skill: "cmdSkillUsage",
};

const DESCRIPTION_KEYS: Record<string, TKey> = {
  goal: "cmdGoalDesc",
  skill: "cmdSkillDesc",
  pause: "cmdPauseDesc",
  resume: "cmdResumeDesc",
  stop: "cmdStopDesc",
  retry: "cmdRetryDesc",
  close: "cmdCloseDesc",
  archive: "cmdArchiveDesc",
  help: "cmdHelpDesc",
};

/** What the composer needs to show and change the skills of the base briefed with the orders. */
export interface ComposerSkills {
  base: readonly BaseSkill[];
  pinned: readonly string[];
  auto: boolean;
  /** The single skills of the project of the session: they go with every order, and are set in the settings. */
  fromProject?: readonly string[];
  onMatch: (order: string) => Promise<BaseSkill[]>;
  onSearch: (query: string) => Promise<BaseSkill[]>;
  onPin: (name: string) => void | Promise<void>;
  onUnpin: (name: string) => void | Promise<void>;
}

/** The stage of the order being typed, and the model it will run with. */
export interface ComposerStage {
  stage: WorkStage;
  model: string | null;
  fromStage: boolean;
}

/** The interface key of each stage, as ActionsBoard maps them. */
const STAGE_KEYS = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
} as const;

/** The usage and the description of a command in the interface language. */
export function describeCommand(
  command: SessionCommandDescriptor,
  t: (key: TKey) => string
): { usage: string; description: string } {
  if ("custom" in command) return { usage: command.usage, description: command.description };
  if (command.name === "loop") return { usage: t("cmdGoalUsage").replace("/goal", "/loop"), description: t("cmdGoalDesc") };
  const usageKey = USAGE_KEYS[command.name];
  const descriptionKey = DESCRIPTION_KEYS[command.name];
  return {
    usage: usageKey ? t(usageKey) : command.usage,
    description: descriptionKey ? t(descriptionKey) : command.description,
  };
}

interface FollowUpComposerProps {
  agentName: string;
  /** True while the agent is working: the send button then becomes the stop button. */
  running: boolean;
  /** True while a message is on its way to the agent. */
  sending: boolean;
  /** Commands the daemon runs itself. Typed with a slash, they are suggested and may run while the agent works. */
  commands?: readonly SessionCommandDescriptor[];
  /** Skills of the base, briefed with the orders. Nothing is shown without them. */
  skills?: ComposerSkills;
  /** The stage of the order being typed, and the model it will run with. Null while nothing is typed. */
  stageOf?: (order: string) => ComposerStage | null;
  onSend: (text: string, options?: { skipSkills?: string[] }) => void | Promise<void>;
  onCancel: () => void | Promise<void>;
}

/** Continue the conversation from the session page. Enter sends, Shift+Enter starts a new line. */
export const FollowUpComposer: React.FC<FollowUpComposerProps> = ({
  agentName,
  running,
  sending,
  commands = [],
  skills,
  stageOf,
  onSend,
  onCancel,
}) => {
  const t = useT();
  const [value, setValue] = useState("");
  const [highlight, setHighlight] = useState(0);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  // Skills set aside for the order being typed, passed on when it is sent.
  const skippedSkills = useRef<string[]>([]);
  // The stage the order being typed names, and the model it will run with. Null while nothing is typed.
  const preview = previewCommand(value, commands);
  const draft = preview ?? value;
  const stageHint = useMemo(() => (stageOf ? stageOf(draft.trim()) : null), [stageOf, draft]);

  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, MAX_ROWS_PX)}px`;
  }, [value]);

  // While only the beginning of a command is typed, the matching commands are offered.
  const suggestions = useMemo(() => commandMatches(value, commands), [value, commands]);
  const menuOpen = suggestions.length > 0;
  // A command goes to the daemon, not to the agent: it can run while a turn is in progress.
  const command = preview === null && looksLikeCommand(value.trim());
  const canSend = value.trim().length > 0 && !sending && (!running || command);
  const stopMode = running && !command;

  const complete = (commandDescriptor: SessionCommandDescriptor) => {
    setValue(`/${commandDescriptor.name} `);
    setHighlight(0);
    fieldRef.current?.focus();
  };

  const submit = async () => {
    const text = value.trim();
    if (!text || !canSend) return;
    const skipSkills = skippedSkills.current;
    await onSend(text, skipSkills.length > 0 ? { skipSkills } : undefined);
    setValue("");
  };

  return (
    <form
      className="composer"
      title={t("composerHint")}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {menuOpen && (
        <ul className="cmd-menu" role="listbox" aria-label={t("commandsMenu")}>
          {suggestions.map((candidate, index) => {
            const described = describeCommand(candidate, t);
            return (
              <li
                key={candidate.name}
                role="option"
                aria-selected={index === highlight}
                className={`cmd-item ${index === highlight ? "is-hi" : ""}`}
                // Pressed, not clicked: the field keeps the focus and the caret.
                onMouseDown={(event) => {
                  event.preventDefault();
                  complete(candidate);
                }}
                onMouseEnter={() => setHighlight(index)}
              >
                <span className="cmd-usage">{described.usage}</span>
                <span className="cmd-desc">{described.description}</span>
              </li>
            );
          })}
          <li className="cmd-hint" aria-hidden="true">
            {t("commandMenuHint")}
          </li>
        </ul>
      )}

      {skills && skills.base.length > 0 && (
        <SkillBar
          draft={draft}
          pinned={skills.pinned}
          fromProject={skills.fromProject}
          base={skills.base}
          auto={skills.auto}
          onMatch={skills.onMatch}
          onSearch={skills.onSearch}
          onPin={skills.onPin}
          onUnpin={skills.onUnpin}
          onSkippedChange={(names) => {
            skippedSkills.current = names;
          }}
          returnFocus={() => fieldRef.current?.focus()}
        />
      )}

      {preview !== null && (
        <div className="cmd-preview" aria-live="polite">
          {t("commandPreview")}<pre className="is-code">{preview}</pre>
        </div>
      )}
      {stageHint ? (
        <p className="composer-stage">
          {t("composerStage", { stage: t(STAGE_KEYS[stageHint.stage]) })}
          {stageHint.model ? ` · ${t("composerStageModel", { model: stageHint.model })}` : ""}
        </p>
      ) : null}

      <textarea
        ref={fieldRef}
        className="composer-input"
        rows={1}
        enterKeyHint="send"
        value={value}
        placeholder={t("followUpPlaceholderAgent", { agent: agentName })}
        aria-label={t("followUpPlaceholderAgent", { agent: agentName })}
        onChange={(event) => {
          setValue(event.target.value);
          setHighlight(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (menuOpen) {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setHighlight((current) => (current + 1) % suggestions.length);
              return;
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setHighlight((current) => (current - 1 + suggestions.length) % suggestions.length);
              return;
            }
            // Tab and Enter complete the name; a second Enter then runs the command.
            if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
              event.preventDefault();
              complete(suggestions[highlight]!);
              return;
            }
          }
          if (event.key !== "Enter" || event.shiftKey) return;
          event.preventDefault();
          void submit();
        }}
      />
      <div className="composer-actions">
        {stopMode ? (
          <button
            type="button"
            className="composer-btn composer-stop"
            title={t("cancelTurn")}
            aria-label={t("cancelTurn")}
            onClick={() => void onCancel()}
          >
            <IconStop size={14} />
          </button>
        ) : (
          <button
            type="submit"
            className="composer-btn composer-send"
            title={t("send")}
            aria-label={t("send")}
            disabled={!canSend}
          >
            <IconSend size={14} />
          </button>
        )}
      </div>
    </form>
  );
};
