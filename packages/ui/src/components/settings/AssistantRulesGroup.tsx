import React, { useEffect, useState } from "react";
import { useLang } from "../../i18n";
import { ntr } from "../../nodStrings";
import { SettingGroup, SettingRow, useSettings, useStr } from "./primitives";

/** A long text of the settings: typed at once, kept when the field is left or receives Cmd or Ctrl with Enter. Escape brings the kept text back. */
const TextAreaRow: React.FC<{
  id: string;
  label: string;
  description: string;
  value: string;
  placeholder?: string;
  rows: number;
  maxLength?: number;
  onCommit: (next: string) => boolean | void | Promise<boolean | void>;
}> = ({ id, label, description, value, placeholder, rows, maxLength, onCommit }) => {
  const [text, setText] = useState(value);
  // The text of the daemon replaces what was typed only while nothing was typed since.
  useEffect(() => {
    setText(value);
  }, [value]);

  const commit = () => {
    const next = text.trim();
    if (next === value) return;
    // A text the daemon refused leaves the field, which shows the one that is kept.
    void Promise.resolve(onCommit(next)).then((kept) => {
      if (kept === false) setText(value);
    });
  };

  return (
    <SettingRow label={label} htmlFor={id} description={description} wide>
      <textarea
        id={id}
        className="field set-area"
        rows={rows}
        maxLength={maxLength}
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setText(value);
          }
        }}
      />
    </SettingRow>
  );
};

/**
 * The instructions the assistant always follows: the standing ones and the writing style. They
 * were set in Mémoire et règles alone; the settings hold them too (as Paseo keeps the prompts
 * with the agent). The list of all the rules stays in Mémoire et règles.
 */
export const AssistantRulesGroup: React.FC = () => {
  const lang = useLang();
  const s = useStr();
  const { settings, change } = useSettings();

  return (
    <SettingGroup title={s("rulesSection")} hint={s("rulesHint")}>
      <TextAreaRow
        id="set-standing-instruction"
        label={ntr(lang, "standingTitle")}
        description={ntr(lang, "standingHint")}
        value={settings.standingInstruction ?? ""}
        placeholder={ntr(lang, "standingPlaceholder")}
        rows={3}
        onCommit={(next) => change({ standingInstruction: next })}
      />
      <TextAreaRow
        id="set-writing-style"
        label={ntr(lang, "writingStyleTitle")}
        description={ntr(lang, "writingStyleHint")}
        value={settings.writingStyle ?? ""}
        placeholder={ntr(lang, "writingStylePlaceholder")}
        rows={2}
        maxLength={600}
        onCommit={(next) => change({ writingStyle: next })}
      />
    </SettingGroup>
  );
};
