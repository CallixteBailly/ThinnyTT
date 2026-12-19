import React, { useEffect, useRef, useState } from "react";
import { PROJECT_KNOWLEDGE_MAX, type KnowledgePart } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { type SaveState } from "./ContextTab";
import { shownText } from "./InstructionsEditor";

/** What each text of knowledge is called, and what its field says when it is empty. */
const WORDS = {
  businessLogic: { head: "contextBusinessHead", hint: "contextBusinessHint", placeholder: "contextBusinessPlaceholder" },
  dataSchema: { head: "contextSchemaHead", hint: "contextSchemaHint", placeholder: "contextSchemaPlaceholder" },
} as const;

/**
 * Why a draft failed, said whole. The daemon names the failure by its code: a model that is not
 * there, and a model that answered nothing, are said in the words of the dictionary; any other
 * failure says what it was.
 */
export function knowledgeDraftError(err: unknown, strings: { noModel: string; unanswered: string; failed: string; colon: string }): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "no_model") return strings.noModel;
  if (code === "failed") return strings.unanswered;
  return `${strings.failed}${strings.colon}${err instanceof Error ? err.message : String(err)}`;
}

export interface KnowledgeEditorProps {
  part: KnowledgePart;
  /** The text as it is registered. */
  text: string;
  /** What became of the last save. */
  state: SaveState;
  /** A draft by the assistant, waiting to be read. Null: none waits. */
  draft: string | null;
  /** The assistant is writing this text. */
  drafting: boolean;
  /** Why the last draft failed, said whole. Null when none did. */
  draftFailure: string | null;
  /** Called with the text when the field is left and the text changed. */
  onSave: (text: string) => Promise<void> | void;
  onDraft: () => void;
  onKeepDraft: () => void;
  onRejectDraft: () => void;
}

/**
 * One of the two texts of knowledge of a project: what it does, or its schema. The owner types it,
 * or asks the assistant for a draft. A draft is read before it is kept: while it waits, the field
 * of the registered text is not drawn, and nothing leaves to the agents.
 */
export const KnowledgeEditor: React.FC<KnowledgeEditorProps> = ({ part, text, state, draft, drafting, draftFailure, onSave, onDraft, onKeepDraft, onRejectDraft }) => {
  const t = useT();
  const words = WORDS[part];
  const [typed, setTyped] = useState(text);
  // The last text this field sent.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    setTyped((current) => shownText(text, current, sent.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  const save = () => {
    if (typed === text) return;
    sent.current = typed;
    void onSave(typed);
  };
  // A draft kept goes into the field before it is saved: if the daemon refuses it, the text stays
  // there to be corrected, and is never lost.
  const keep = () => {
    sent.current = null;
    setTyped(draft ?? "");
    onKeepDraft();
  };
  return (
    <section className="journal-section" aria-labelledby={`ctx-${part}`}>
      <h2 id={`ctx-${part}`} className="journal-head">{t(words.head)}</h2>
      <p className="skse-state">{t(words.hint)}</p>
      {draft === null ? (
        <>
          {/* While the assistant writes, the field waits: strokes typed then would be lost when the draft lands. */}
          <textarea
            className="skse-note ctx-instructions"
            value={typed}
            rows={10}
            maxLength={PROJECT_KNOWLEDGE_MAX}
            placeholder={t(words.placeholder)}
            aria-label={t(words.head)}
            disabled={drafting}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={save}
          />
          <div className="kcard-actions">
            <button type="button" className="mini-btn" disabled={drafting} onClick={onDraft}>
              {drafting ? t("contextDraftWriting") : t("contextDraftAsk")}
            </button>
          </div>
          <p className="skse-state">
            {t(typed.length === 1 ? "contextKnowledgeCharsOne" : "contextKnowledgeCharsMany", { count: typed.length, max: PROJECT_KNOWLEDGE_MAX })}
            {state === "saving" ? ` · ${t("contextSaving")}` : state === "saved" ? ` · ${t("contextKnowledgeSaved")}` : ""}
          </p>
        </>
      ) : (
        // A draft waits to be read: the field of the registered text is not drawn, so nothing is
        // typed over it, and nothing leaves to the agents until the draft is kept.
        <div className="skread" role="group" aria-label={t("contextDraftKeep")}>
          <p className="skse-state">{t("contextDraftPending")}</p>
          <ChatMarkdown text={draft} className="skread-body" />
          <div className="kcard-actions">
            <button type="button" className="btn btn-sm btn-go" onClick={keep}>
              {t("contextDraftKeep")}
            </button>
            <button type="button" className="mini-btn" onClick={onRejectDraft}>
              {t("contextDraftReject")}
            </button>
          </div>
        </div>
      )}
      {draftFailure ? <p className="journal-empty t-error">{draftFailure}</p> : null}
      {typeof state === "object" ? <p className="journal-empty t-error">{state.error}</p> : null}
    </section>
  );
};
