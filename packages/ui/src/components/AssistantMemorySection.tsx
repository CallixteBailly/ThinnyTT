import React, { useEffect, useRef, useState } from "react";
import type { AssistantFact, AssistantMemoryPayload } from "@thinnytt/shared";
import { useLang, useT } from "../i18n";
import { formatDay } from "./chat/transcript";
import { SettingBlock, SettingItem, SettingList, SettingNote, SettingRow, SwitchRow } from "./settings/primitives";

export interface AssistantMemorySectionProps {
  /** What the daemon keeps; null until it answered. */
  memory: AssistantMemoryPayload | null;
  /** The switch of the memory: it is saved with the other settings, at once. */
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  onAdd: (text: string) => Promise<void>;
  onForget: (id: string) => Promise<void>;
  onForgetAll: () => Promise<void>;
  onForgetConversation: () => Promise<void>;
}

/** How long a forget command waits for its confirmation before it takes its name back. */
const CONFIRM_MS = 4000;
/** Facts shown at most in the list: the rest is kept, only not drawn. */
const SHOWN_FACTS = 50;
/** Below this gap a fact was only written: its two dates are one. */
const SEEN_AGAIN_MS = 1000;

/** The dates of a fact under its text: the day it was learned, and the day it was last said again. */
function factDates(fact: AssistantFact, lang: "fr" | "en", t: ReturnType<typeof useT>): string {
  const since = t("memoryFactSince", { date: formatDay(fact.createdAt, lang) });
  const seenAgain = Date.parse(fact.updatedAt) - Date.parse(fact.createdAt) > SEEN_AGAIN_MS;
  return seenAgain ? `${since}, ${t("memoryFactSeen", { date: formatDay(fact.updatedAt, lang) })}` : since;
}

type ForgetCommand = "conversation" | "all";

/**
 * The memory of the assistant in the settings: its switch, a fact kept by hand, what is kept
 * with a way to forget it, and the conversation it recalls. Every command is in view at rest, on its row.
 */
export const AssistantMemorySection: React.FC<AssistantMemorySectionProps> = ({
  memory,
  enabled,
  onToggle,
  onAdd,
  onForget,
  onForgetAll,
  onForgetConversation,
}) => {
  const t = useT();
  const lang = useLang();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // The forget command that waits for a second click.
  const [confirming, setConfirming] = useState<ForgetCommand | null>(null);
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    },
    [],
  );

  const facts = memory?.facts ?? [];
  const conversationMessages = memory?.conversationMessages ?? 0;
  // Each count takes the plural it calls for: 1 fait retenu, 2 faits retenus.
  const summary = memory
    ? `${t(facts.length === 1 ? "memoryFactOne" : "memoryFactMany", { n: facts.length })}, ${t(conversationMessages === 1 ? "memoryMessageOne" : "memoryMessageMany", { n: conversationMessages })}${t("memorySummaryTail")}`
    : "";

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setMessage(done);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      setMessage(
        reason === "Fact refused" ? t("memoryFactRefused") : reason ? reason : t("memoryFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleKeep = async () => {
    const text = draft.trim();
    if (!text) return;
    await run(async () => {
      await onAdd(text);
      setDraft("");
    }, t("memoryKept"));
  };

  // A first click arms the command, a second one runs it. Forgetting cannot be undone.
  const handleForget = async (command: ForgetCommand) => {
    if (confirming !== command) {
      setConfirming(command);
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirming(null), CONFIRM_MS);
      return;
    }
    if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    setConfirming(null);
    await run(command === "all" ? onForgetAll : onForgetConversation, t("memoryForgotten"));
  };

  return (
    <section className="set-group" aria-labelledby="set-memory-title">
      <h3 id="set-memory-title" className="set-group-title">
        {t("memorySection")}
      </h3>
      {memory && (
        <p className="set-group-hint">{summary}</p>
      )}
      <div className="set-rows">
        <SwitchRow
          id="set-memory"
          label={t("memoryEnabled")}
          description={t("memoryHint")}
          checked={enabled}
          onChange={onToggle}
        />
        <SettingRow label={t("memoryAddLabel")} htmlFor="set-memory-fact" wide>
          <div className="set-control">
            <input
              id="set-memory-fact"
              className="field"
              type="text"
              maxLength={200}
              value={draft}
              placeholder={t("memoryAddPlaceholder")}
              onChange={(event) => setDraft(event.target.value)}
              // Enter keeps the fact alone: no form is sent.
              onKeyDown={(event) => {
                if (event.key === "Enter" && draft.trim()) {
                  event.preventDefault();
                  void handleKeep();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || draft.trim().length === 0}
              onClick={() => void handleKeep()}
            >
              {t("memoryKeep")}
            </button>
          </div>
        </SettingRow>
        {facts.length === 0 ? (
          <SettingRow label={t("memoryEmpty")} />
        ) : (
          <SettingList label={t("memoryFacts")}>
            {facts.slice(0, SHOWN_FACTS).map((fact) => (
              <SettingItem
                key={fact.id}
                label={fact.text}
                description={`${factDates(fact, lang, t)}${fact.source === "user" ? ` · ${t("memoryByHand")}` : ""}`}
              >
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void run(() => onForget(fact.id), t("memoryForgotten"))}
                >
                  {t("memoryForgetOne")}
                </button>
              </SettingItem>
            ))}
          </SettingList>
        )}
      </div>
      <SettingBlock>
        <div className="cua-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || conversationMessages === 0}
            onClick={() => void handleForget("conversation")}
          >
            {confirming === "conversation" ? t("memoryConfirm") : t("memoryForgetConversation")}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={busy || facts.length === 0}
            onClick={() => void handleForget("all")}
          >
            {confirming === "all" ? t("memoryConfirm") : t("memoryForgetAll")}
          </button>
        </div>
        <SettingNote live>{message}</SettingNote>
      </SettingBlock>
    </section>
  );
};
