/**
 * The readiness of ThinnyTT on this Mac: what each check is, the page of System Settings that
 * fixes it, and one sentence by language. Shared by the daemon (the spoken reply, the doctor)
 * and by the console (the page, the notice).
 */

export type ReadinessCheckId =
  | "screen_recording"
  | "accessibility"
  | "microphone"
  | "speech_recognition"
  | "assistant_key"
  | "helper"
  | "shell_link"
  | "way_to_talk";

export type ReadinessCheckState = "ok" | "problem" | "optional";

export type ReadinessFix =
  | { kind: "system_settings"; url: string }
  | { kind: "assistant" }
  | { kind: "mac" }
  | { kind: "voice" };

export interface ReadinessCheck {
  id: ReadinessCheckId;
  state: ReadinessCheckState;
  fix: ReadinessFix;
}

/** What the shell alone knows; each value is null when it could not be read. */
export interface ShellReadiness {
  microphone: boolean | null;
  speechRecognition: boolean | null;
  hotkey: boolean | null;
  wakeWord: boolean | null;
  /** Epoch ms of the last post of the shell. */
  at: number;
}

export interface ReadinessReport {
  checkedAt: string;
  ok: boolean;
  checks: ReadinessCheck[];
  /** True when the shell is connected (it posted in the last five minutes). */
  shell: boolean;
}

export const READINESS_CHECK_IDS: readonly ReadinessCheckId[] = Object.freeze([
  "screen_recording",
  "accessibility",
  "microphone",
  "speech_recognition",
  "assistant_key",
  "helper",
  "shell_link",
  "way_to_talk",
]);

const SECURITY = "x-apple.systempreferences:com.apple.preference.security?Privacy_";
const PAGES: Partial<Record<ReadinessCheckId, string>> = Object.freeze({
  screen_recording: `${SECURITY}ScreenCapture`,
  accessibility: `${SECURITY}Accessibility`,
  microphone: `${SECURITY}Microphone`,
  speech_recognition: `${SECURITY}SpeechRecognition`,
});

/** The page of System Settings that grants the permission, or null when the check has none. */
export function readinessSettingsUrl(id: ReadinessCheckId): string | null {
  return PAGES[id] ?? null;
}

const SENTENCES: Readonly<Record<ReadinessCheckId, { fr: string; en: string }>> = Object.freeze({
  screen_recording: {
    fr: "Il manque l'autorisation Enregistrement de l'écran à ThinnyTT.",
    en: "Screen Recording is not allowed for ThinnyTT.",
  },
  accessibility: {
    fr: "Il manque l'autorisation Accessibilité à ThinnyTT.",
    en: "Accessibility is not allowed for ThinnyTT.",
  },
  microphone: {
    fr: "Il manque l'autorisation Micro à ThinnyTT.",
    en: "The microphone is not allowed for ThinnyTT.",
  },
  speech_recognition: {
    fr: "Il manque l'autorisation Reconnaissance vocale à ThinnyTT.",
    en: "Speech Recognition is not allowed for ThinnyTT.",
  },
  assistant_key: {
    fr: "Aucune clé n'est configurée pour l'assistant.",
    en: "No key is configured for the assistant.",
  },
  helper: {
    fr: "L'outil de contrôle de l'écran est absent : réinstalle-le depuis Réglages, page Mac.",
    en: "The screen control tool is missing: install it again from Settings, Mac.",
  },
  shell_link: {
    fr: "L'application du Mac n'est pas reliée au démon.",
    en: "The Mac app is not connected to the daemon.",
  },
  way_to_talk: {
    fr: "Aucun moyen de parler à ThinnyTT : active le mot de réveil ou enregistre le raccourci.",
    en: "No way to talk to ThinnyTT: turn on the wake word or register the hotkey.",
  },
});

/** One sentence that says what is missing, in the language of the console. */
export function readinessSentence(id: ReadinessCheckId, lang: "fr" | "en"): string {
  return SENTENCES[id][lang];
}

/** What the three fixes that are not a page of System Settings open in the settings of the console. */
export function readinessSettingsTab(id: ReadinessCheckId): "providers" | "mac" | "voice" | null {
  if (id === "assistant_key") return "providers";
  if (id === "helper" || id === "shell_link") return "mac";
  if (id === "way_to_talk") return "voice";
  return null;
}
