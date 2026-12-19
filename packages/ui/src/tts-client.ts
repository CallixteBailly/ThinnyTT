import type { ResolvedLanguage, VoiceMode } from "@thinnytt/shared";
import { splitSpeechSentences } from "@thinnytt/shared";
import type { SettingsStringKey } from "./settingsStrings";
import {
  getStoredToken,
  isNativeShellAvailable,
  postNativeCommand,
  resolveApiUrl,
  speakInBrowser,
} from "./api";

/**
 * The voice of the page: the audio the daemon serves (a draft of the studio, the sample of a
 * kept voice), and the replies spoken in a plain browser with the engine, sentence by sentence.
 * Inside the native shell the page stays out of it: the shell fetches and plays (the native
 * action playAudio for an audio, the action speak for a text).
 */

/** The audio of an attempt not kept yet. Null when the name is not one of the daemon. */
export function ttsDraftAudioPath(draft: string): string | null {
  return /^[1-9][0-9]{0,9}-(fr|en)$/.test(draft) ? `/api/tts/drafts/${draft}.wav` : null;
}

/** The kept sample of a created voice. Null when the id is not one the daemon would accept. */
export function ttsVoiceSamplePath(voiceId: string): string | null {
  return /^[A-Za-z0-9-]{1,64}$/.test(voiceId) ? `/api/tts/voices/${voiceId}/sample.wav` : null;
}

/** The refusals of the engine said in the words of the interface, by the code the daemon answers. */
const TTS_REFUSAL_KEYS: Readonly<Record<string, SettingsStringKey>> = {
  engine_missing: "ttsRefusedEngineMissing",
  model_missing: "ttsRefusedModelMissing",
  worker_failed: "ttsRefusedWorkerFailed",
  timeout: "ttsRefusedTimeout",
  engine_busy: "ttsRefusedEngineBusy",
  draft_missing: "ttsRefusedDraftMissing",
  not_found: "ttsRefusedGone",
  bad_request: "ttsRefusedRequest",
  install_running: "ttsRefusedInstallRunning",
  internal: "ttsRefusedInternal",
};

/**
 * The key of the sentence that says a refusal of the daemon in the words of the interface, or
 * null when it gave no code the tab knows (its own sentence is shown then).
 */
export function ttsFailureKey(error: unknown): SettingsStringKey | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? (TTS_REFUSAL_KEYS[code] ?? null) : null;
}

/** True when a reply must be spoken by the engine of the daemon, in the page itself. */
export function browserSpeaksWithEngine(voiceMode: VoiceMode): boolean {
  return voiceMode === "qwen" && !isNativeShellAvailable();
}

/** Fetches an audio of the daemon with the token in a header (never in the URL) and returns it. */
export async function fetchTtsAudio(path: string): Promise<Blob> {
  if (!path.startsWith("/api/tts/")) throw new Error("Only the routes of the voice may be fetched");
  const token = getStoredToken();
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(resolveApiUrl(path), { headers });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

let previewAudio: HTMLAudioElement | null = null;
let previewUrl: string | null = null;

/** Pauses the preview that plays, if any, and revokes its object URL: nothing sounds twice. */
function dropPreview(): void {
  const audio = previewAudio;
  const url = previewUrl;
  previewAudio = null;
  previewUrl = null;
  if (audio) audio.pause();
  if (url) URL.revokeObjectURL(url);
}

/** Plays an audio of the daemon: through the shell when there is one, else in the page. */
export async function playTtsAudioViaShellOrBrowser(path: string): Promise<void> {
  if (postNativeCommand({ action: "playAudio", path })) return;
  // The previous preview is paused before the download, so two previews never overlap.
  dropPreview();
  try {
    const blob = await fetchTtsAudio(path);
    // A preview launched while this one was downloading takes its place here.
    dropPreview();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    previewUrl = url;
    previewAudio = audio;
    audio.onended = () => {
      if (previewAudio === audio) {
        previewAudio = null;
        previewUrl = null;
        URL.revokeObjectURL(url);
      }
    };
    await audio.play();
  } catch {
    // No audio to hear: the tab shows the states it has, nothing breaks.
  }
}

/**
 * Stops a preview playing in the page: the stop of the console reaches it (stopSpeaking of
 * api.ts), as the stop of the shell reaches the preview the shell plays.
 */
export function stopPreviewInBrowser(): void {
  dropPreview();
}

/** The replies of the engine in the page: one at a time, numbered, so a late one is dropped. */
let replyAudio: HTMLAudioElement | null = null;
let replyUrl: string | null = null;
let replyGeneration = 0;

/** Pauses the reply audio that plays, if any, and revokes its object URL. */
function dropReplyAudio(): void {
  const audio = replyAudio;
  const url = replyUrl;
  replyAudio = null;
  replyUrl = null;
  if (audio) audio.pause();
  if (url) URL.revokeObjectURL(url);
}

/**
 * Plays one sentence of a reply. The promise settles when the sentence is over, or when a stop,
 * a newer reply or an error pauses the audio. The object URL is revoked exactly once: here
 * when the sound ended alone, or by the drop that paused it.
 */
function playReplyUrl(url: string): Promise<void> {
  const audio = new Audio(url);
  replyUrl = url;
  replyAudio = audio;
  return new Promise<void>((resolve) => {
    let done = false;
    const settle = () => {
      if (done) return;
      done = true;
      if (replyAudio === audio) {
        replyAudio = null;
        replyUrl = null;
        URL.revokeObjectURL(url);
      }
      resolve();
    };
    audio.onended = settle;
    audio.onpause = settle;
    audio.onerror = settle;
    void audio.play().catch(() => settle());
  });
}

async function synthesizeSentence(sentence: string, language: ResolvedLanguage): Promise<Blob> {
  const token = getStoredToken();
  const headers = new Headers({ "Content-Type": "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(resolveApiUrl("/api/tts/synthesize"), {
    method: "POST",
    headers,
    body: JSON.stringify({ text: sentence, language }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

/**
 * Speaks a reply in the page with the engine of the daemon: one sentence at a time, each
 * fetched as the previous one ends (splitSpeechSentences cuts like the shell does). A refusal
 * before anything sounded gives the floor back to the voice of the browser for the whole text;
 * a sentence that fails later is skipped. A newer reply or a stop ends this one: the generation
 * is checked again after each fetch, and a sentence synthesized for a stale generation is
 * dropped without playing, its object URL revoked. The reply takes the floor: a preview of the
 * tab Voix still playing in the page ends when it starts.
 */
export async function speakReplyInBrowser(
  text: string,
  language: ResolvedLanguage,
  voiceMode: VoiceMode,
): Promise<void> {
  const cleaned = text.trim();
  if (!cleaned) return;
  const generation = ++replyGeneration;
  dropPreview();
  dropReplyAudio();
  if (!browserSpeaksWithEngine(voiceMode)) {
    speakInBrowser(cleaned, language);
    return;
  }
  let played = false;
  try {
    for (const sentence of splitSpeechSentences(cleaned)) {
      if (generation !== replyGeneration) return;
      const blob = await synthesizeSentence(sentence, language);
      const url = URL.createObjectURL(blob);
      if (generation !== replyGeneration) {
        URL.revokeObjectURL(url);
        return;
      }
      await playReplyUrl(url);
      played = true;
    }
  } catch {
    if (!played && generation === replyGeneration) speakInBrowser(cleaned, language);
  }
}

/** Ends a reply the engine was speaking in the page: a stop or a newer reply cuts it here. */
export function stopEngineReply(): void {
  replyGeneration += 1;
  dropReplyAudio();
}

/** Speaks a text for a button of the tab Voix ("Écouter"): the shell, else the page. */
export function speakSampleViaShellOrBrowser(
  text: string,
  language: ResolvedLanguage,
  voiceMode: VoiceMode,
): void {
  const cleaned = text.trim();
  if (!cleaned) return;
  if (postNativeCommand({ action: "speak", text: cleaned, language })) return;
  // In the page, the reply takes the floor: speakReplyInBrowser ends the preview that plays.
  void speakReplyInBrowser(cleaned, language, voiceMode);
}
