import type { ResolvedLanguage } from "./index";

/** The three models of Qwen3-TTS 1.7B, in 8 bits, converted for MLX. */
export type TtsModelKey = "custom_voice" | "voice_design" | "base";

export interface TtsModelSpec {
  key: TtsModelKey;
  repo: string;
  /** What the page calls it. */
  label: string;
  bytes: number;
}

export const TTS_MLX_AUDIO_VERSION = "0.6.12";

export const TTS_MODELS: readonly TtsModelSpec[] = [
  { key: "custom_voice", repo: "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit", label: "CustomVoice", bytes: 3080141538 },
  { key: "voice_design", repo: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit", label: "VoiceDesign", bytes: 3080140867 },
  { key: "base", repo: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit", label: "Base", bytes: 3104158788 },
];

export const TTS_TOTAL_BYTES: number = TTS_MODELS.reduce((sum, model) => sum + model.bytes, 0);

export interface TtsSpeaker {
  /** The name the model knows (lowercase, with underscores). */
  id: string;
  /** The name the page shows. */
  name: string;
}

export const QWEN_SPEAKERS: readonly TtsSpeaker[] = [
  { id: "serena", name: "Serena" },
  { id: "vivian", name: "Vivian" },
  { id: "uncle_fu", name: "Uncle Fu" },
  { id: "ryan", name: "Ryan" },
  { id: "aiden", name: "Aiden" },
  { id: "ono_anna", name: "Ono Anna" },
  { id: "sohee", name: "Sohee" },
  { id: "eric", name: "Eric" },
  { id: "dylan", name: "Dylan" },
];

export function isQwenSpeaker(id: string): boolean {
  return QWEN_SPEAKERS.some((speaker) => speaker.id === id);
}

export type TtsVoiceRef = { kind: "preset"; speaker: string } | { kind: "designed"; voiceId: string };

export const DEFAULT_TTS_VOICE = "preset:vivian";

/** The id of a created voice in a setting: letters, digits, hyphens, at most 64. */
const VOICE_ID = /^[A-Za-z0-9-]{1,64}$/;

/** Reads the setting `ttsVoice`. Anything unknown gives the default voice. */
export function parseTtsVoice(value: string | null | undefined): TtsVoiceRef {
  const text = typeof value === "string" ? value.trim() : "";
  const preset = /^preset:([a-z_]+)$/.exec(text);
  if (preset && isQwenSpeaker(preset[1]!)) return { kind: "preset", speaker: preset[1]! };
  if (isQwenSpeaker(text)) return { kind: "preset", speaker: text };
  const designed = /^designed:(.+)$/.exec(text);
  if (designed && VOICE_ID.test(designed[1]!)) return { kind: "designed", voiceId: designed[1]! };
  return { kind: "preset", speaker: "vivian" };
}

export function ttsVoiceValue(ref: TtsVoiceRef): string {
  return ref.kind === "preset" ? `preset:${ref.speaker}` : `designed:${ref.voiceId}`;
}

/** A preset voice speaks with CustomVoice, a created one with Base (it is cloned from its sample). */
export function ttsModelForVoice(ref: TtsVoiceRef): TtsModelKey {
  return ref.kind === "preset" ? "custom_voice" : "base";
}

/** What a reply may be in, with the name the model knows. */
export const TTS_LANGUAGE_NAMES: Record<ResolvedLanguage, string> = { fr: "French", en: "English" };

export const TTS_REFERENCE_TEXT: Record<ResolvedLanguage, string> = {
  fr: "Bonjour, je suis Thinny, ton assistant. Je peux lancer une session, préparer un rapport ou lire un message. Dis-moi ce que tu veux faire, et je m'en occupe.",
  en: "Hello, I am Thinny, your assistant. I can start a session, prepare a report or read a message. Tell me what you want done, and I will take care of it.",
};

export const TTS_SAMPLE_TEXT: Record<ResolvedLanguage, string> = {
  fr: "Bonjour, je suis Thinny. Voici ma voix : je lis tes réponses et je te réponds à voix haute.",
  en: "Hello, I am Thinny. This is my voice: I read your replies out loud and answer you.",
};

export const TTS_DESIGN_EXAMPLES: Record<ResolvedLanguage, readonly [string, string, string]> = {
  fr: [
    "Une voix de femme jeune, chaleureuse et posée, au timbre clair.",
    "Une voix d'homme grave et calme, à la diction nette.",
    "Une voix énergique, au débit vif et au ton enjoué.",
  ],
  en: [
    "A young female voice, warm and calm, with a clear timbre.",
    "A low, calm male voice with crisp diction.",
    "An energetic voice, quick and cheerful.",
  ],
};

export interface TtsDesignedVoice {
  id: string;
  name: string;
  description: string;
  /** The language of its kept sample. */
  language: ResolvedLanguage;
  /** The seed its sample was made with: the same seed gives the same audio again. */
  seed: number;
  createdAt: string;
}

/** What sits beside the audio of an attempt not kept yet. */
export interface TtsDraftMeta {
  seed: number;
  description: string;
  language: ResolvedLanguage;
  createdAt: string;
}

/** `<seed>-<language>`: the name of a draft, on the disk and in the routes. */
export const TTS_DRAFT_PATTERN = /^[1-9][0-9]{0,9}-(fr|en)$/;

export function isTtsDraftName(name: string): boolean {
  return TTS_DRAFT_PATTERN.test(name);
}

export type TtsEngineState = "missing" | "installing" | "ready" | "error";
export type TtsWorkerState = "stopped" | "starting" | "ready" | "failed";

export interface TtsProgress {
  step: "environment" | "download";
  /** The model being downloaded, or the step of the environment. */
  label: string;
  /** From 0 to 1 over the whole installation. */
  fraction: number;
  bytes: number;
  totalBytes: number;
}

export interface TtsModelInfo {
  present: boolean;
  /** What the model weighs on the disk when it is there, 0 otherwise. */
  bytes: number;
}

export interface TtsStatus {
  state: TtsEngineState;
  installing: boolean;
  progress: TtsProgress | null;
  error: { code: string; message: string } | null;
  models: Record<TtsModelKey, TtsModelInfo>;
  totalBytes: number;
  downloadedBytes: number;
  /** The Python environment is installed. */
  environment: boolean;
  worker: TtsWorkerState;
  resident: TtsModelKey[];
  /** The requests waiting and the one being answered. */
  queued: number;
  voices: TtsDesignedVoice[];
  diskFreeBytes: number | null;
  /** The environment is installed and the model of the current voice is on the disk. */
  voiceAvailable: boolean;
}

/** One decimal: 9.3 for the three models. */
export function gigabytes(bytes: number): number {
  return Math.round((bytes / 1_000_000_000) * 10) / 10;
}

/**
 * The sentences of a text, for the page in a plain browser (the shell has its own splitter).
 * A sentence ends at `.`, `!`, `?`, `;` or a line break; the signs that close it (a quote, a
 * bracket, a guillemet) stay attached. A clause without a mark is cut at its last space past
 * 180 characters, and never under 40.
 */
export function splitSpeechSentences(text: string): string[] {
  const result: string[] = [];
  let current = "";
  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) result.push(trimmed);
    current = "";
  };
  for (let index = 0; index < text.length; index++) {
    const ch = text[index]!;
    current += ch;
    if (ch === "." || ch === "!" || ch === "?" || ch === ";" || ch === "\n") {
      while (index + 1 < text.length && "\"')]*_»".includes(text[index + 1]!)) {
        index += 1;
        current += text[index]!;
      }
      flush();
    } else if (current.length >= 180) {
      const lastSpace = current.lastIndexOf(" ");
      if (lastSpace > 40) {
        const head = current.slice(0, lastSpace).trim();
        if (head) result.push(head);
        current = current.slice(lastSpace + 1);
      }
    }
  }
  flush();
  return result;
}
