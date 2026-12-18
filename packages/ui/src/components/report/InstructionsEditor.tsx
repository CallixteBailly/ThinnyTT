import React, { useEffect, useRef, useState } from "react";
import { PROJECT_INSTRUCTIONS_MAX } from "@thinnytt/shared";
import { useT } from "../../i18n";

/**
 * The text the field shows when the registered text moves. A text registered elsewhere (another
 * window) is shown; a save of this field answers the text it sent, and the field already holds it
 * or holds a newer one being typed, which stays.
 */
export function shownText(instructions: string, text: string, sent: string | null): string {
  return instructions !== text && instructions !== sent ? instructions : text;
}

/**
 * The word under the field after a failed save. A refusal of the daemon (400) is said in the
 * words of the console, whichever cause it had; any other failure (the daemon out of reach, a
 * server error) says what it was, as before.
 */
export function instructionsSaveError(err: unknown, refused: string): string {
  if ((err as { status?: number })?.status === 400) return refused;
  return err instanceof Error ? err.message : String(err);
}

export interface InstructionsEditorProps {
  /** The instructions as they are registered. */
  instructions: string;
  /** Called with the text when the field is left and the text changed. */
  onChange: (instructions: string) => Promise<void> | void;
  /** What became of the last save. */
  state: "idle" | "saving" | "saved" | { error: string };
}

/** What the owner wrote on how to work in the project. Saved when the field is left. */
export const InstructionsEditor: React.FC<InstructionsEditorProps> = ({ instructions, onChange, state }) => {
  const t = useT();
  const [text, setText] = useState(instructions);
  // The last text this field sent.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    setText((current) => shownText(instructions, current, sent.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instructions]);
  const save = () => {
    if (text === instructions) return;
    sent.current = text;
    void onChange(text);
  };
  return (
    <section className="journal-section" aria-labelledby="ctx-instructions">
      <h2 id="ctx-instructions" className="journal-head">{t("contextInstructionsHead")}</h2>
      <p className="skse-state">{t("contextInstructionsHint")}</p>
      <textarea
        className="skse-note ctx-instructions"
        value={text}
        rows={6}
        maxLength={PROJECT_INSTRUCTIONS_MAX}
        placeholder={t("contextInstructionsPlaceholder")}
        aria-label={t("contextInstructionsHead")}
        onChange={(event) => setText(event.target.value)}
        onBlur={save}
      />
      <p className="skse-state">
        {t(text.length === 1 ? "contextInstructionsCharsOne" : "contextInstructionsCharsMany", { count: text.length })}
        {state === "saving" ? ` · ${t("contextSaving")}` : state === "saved" ? ` · ${t("contextInstructionsSaved")}` : ""}
      </p>
      {typeof state === "object" ? <p className="journal-empty t-error">{state.error}</p> : null}
    </section>
  );
};
