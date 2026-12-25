import type { ThinnySettings } from "@thinnytt/shared";

type SpeechSettings = Pick<ThinnySettings, "ttsEnabled" | "autoSpeakReplies">;

/**
 * Whether the web page itself must speak a reply of the assistant.
 *
 * The daemon sends each reply once as an `assistant.speak` event. Inside the native shell, the shell
 * receives that event on its own socket and speaks it (once: it deduplicates on the reply's
 * speakId). When the page spoke too, the same reply was started twice: the shell cut its own
 * rendering and began again. So the page only speaks in a plain browser, where nothing else does.
 */
export function webSpeaksAssistantReplies(settings: SpeechSettings, nativeShell: boolean): boolean {
  return !nativeShell && settings.ttsEnabled && settings.autoSpeakReplies;
}
