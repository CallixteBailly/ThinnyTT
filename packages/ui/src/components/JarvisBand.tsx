import React, { useEffect, useRef, useState } from "react";
import {
  DEFAULT_ASSISTANT_NAME,
  type LanguageCode,
  type SlimeMood,
  type SlimeStatePayload,
} from "@thinnytt/shared";
import {
  startVoiceCapture,
  stopSpeakingViaShellOrBrowser,
  type VoiceSessionController,
} from "../api";
import { useT, type TKey } from "../i18n";
import { IconMic } from "./Icons";

export interface JarvisBandProps {
  slimeState: SlimeStatePayload;
  language: LanguageCode;
  sending: boolean;
  lastReply?: string | null;
  /** Name given to the assistant in the settings. */
  assistantName?: string;
  onSubmit: (text: string, source: "voice" | "text") => void | Promise<void>;
}

const MOOD_KEYS: Record<SlimeMood, TKey> = {
  idle: "mood_idle",
  working: "mood_working",
  needs_approval: "mood_needs_approval",
  error: "mood_error",
  listening: "mood_listening",
  thinking: "mood_thinking",
  speaking: "mood_speaking",
  standby: "mood_standby",
};

/** The line under the name of the assistant, in the language of the interface.
 *  The shared helper says what its English subtitle means (status); null means free text
 *  from the daemon or from the voice, shown as is. A voice error still comes first. */
function lineFromStatus(
  status: SlimeStatePayload["status"],
  freeSubtitle: string,
  lastReply: string,
  mood: SlimeMood,
  t: (key: TKey, vars?: Record<string, string | number>) => string
): string {
  if (!status) return freeSubtitle;
  switch (status.kind) {
    case "listening":
      return t("listening");
    case "approvals":
      return status.count === 1
        ? t("bandApprovalOne")
        : t("bandApprovalMany", { n: status.count });
    case "running":
      return t("bandRunningOfTotal", { n: status.count, total: status.total });
    case "open":
      return status.count === 1 ? t("bandOpenOne") : t("bandOpenMany", { n: status.count });
    default:
      // Ready (as today, the last reply of the assistant first), thinking, speaking:
      // the text of the mood.
      return lastReply || t(MOOD_KEYS[mood]);
  }
}

function slimeBlobClass(mood: SlimeMood, listening: boolean): string {
  if (mood === "error") return "slime-blob is-error";
  if (mood === "working" || listening) return "slime-blob is-running";
  return "slime-blob is-idle";
}

export const JarvisBand: React.FC<JarvisBandProps> = ({
  slimeState,
  language,
  sending,
  lastReply,
  assistantName = DEFAULT_ASSISTANT_NAME,
  onSubmit,
}) => {
  const t = useT();
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const voiceRef = useRef<VoiceSessionController | null>(null);

  useEffect(() => {
    return () => {
      voiceRef.current?.stop();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput("");
    setVoiceError("");
    await onSubmit(trimmed, "text");
  };

  const handleToggleVoice = () => {
    if (listening) {
      voiceRef.current?.stop();
      voiceRef.current = null;
      setListening(false);
      setVoiceError("");
      return;
    }

    stopSpeakingViaShellOrBrowser();
    setVoiceError("");
    setListening(true);

    voiceRef.current = startVoiceCapture({
      language,
      onPartial: (partial) => {
        setInput(partial);
      },
      onFinal: (finalText) => {
        setInput("");
        setVoiceError("");
        setListening(false);
        voiceRef.current = null;
        void onSubmit(finalText, "voice");
      },
      onError: (errMsg) => {
        setVoiceError(errMsg);
        setListening(false);
        voiceRef.current = null;
      },
      onEnd: () => {
        setListening(false);
        voiceRef.current = null;
      },
    });
  };

  const replyText = lastReply?.trim() || "";
  const liveSubtitle = slimeState.subtitle?.trim() || "";
  const statusLine =
    voiceError ||
    (listening
      ? t("listening")
      : lineFromStatus(slimeState.status, liveSubtitle, replyText, slimeState.mood, t));

  return (
    <footer className="jarvis-band" aria-label={assistantName}>
      <div
        className={slimeBlobClass(slimeState.mood, listening)}
        aria-hidden="true"
      />

      <div className="jarvis-id">
        <b>{assistantName}</b>
        <span title={statusLine}>{statusLine}</span>
      </div>

      <form className="jarvis-band-form" onSubmit={handleSubmit}>
        <button
          type="button"
          className={listening ? "mic-btn is-live" : "mic-btn"}
          onClick={handleToggleVoice}
          disabled={sending}
          aria-label={listening ? t("stopMic") : t("mic")}
          aria-pressed={listening}
          title={listening ? t("stopMic") : t("mic")}
        >
          <IconMic size={16} />
        </button>

        <input
          type="text"
          className="jarvis-input"
          placeholder={t("jarvisPlaceholder", { name: assistantName })}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
        />

        <button
          type="submit"
          className="send-btn"
          disabled={sending || !input.trim()}
        >
          {sending ? t("sending") : t("send")}
        </button>
      </form>
    </footer>
  );
};
