import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import { dict, type TKey } from "../src/i18n";
import { webSpeaksJarvisReplies } from "../src/voice-speak";
import {
  browserSpeaksWithEngine,
  playTtsAudioViaShellOrBrowser,
  speakReplyInBrowser,
  ttsDraftAudioPath,
  ttsFailureKey,
  ttsVoiceSamplePath,
} from "../src/tts-client";
import { api, isNativeShellAvailable, stopSpeakingViaShellOrBrowser } from "../src/api";

const translate = (lang: "fr" | "en", key: TKey, vars?: Record<string, string | number>) => {
  let text: string = dict[lang][key];
  for (const [name, value] of Object.entries(vars ?? {})) text = text.replace(`{${name}}`, String(value));
  return text;
};

describe("who speaks a Jarvis reply", () => {
  const on = { ttsEnabled: true, autoSpeakReplies: true };

  test("inside the native shell the page stays silent: the shell speaks the event itself", () => {
    expect(webSpeaksJarvisReplies(on, true)).toBe(false);
  });

  test("in a plain browser the page speaks, when the settings ask for it", () => {
    expect(webSpeaksJarvisReplies(on, false)).toBe(true);
    expect(webSpeaksJarvisReplies({ ttsEnabled: false, autoSpeakReplies: true }, false)).toBe(false);
    expect(webSpeaksJarvisReplies({ ttsEnabled: true, autoSpeakReplies: false }, false)).toBe(false);
  });
});

describe("assistant name in the interface", () => {
  test("the defaults keep Jarvis and the wake word on", () => {
    expect(DEFAULT_SETTINGS.assistantName).toBe("Jarvis");
    expect(DEFAULT_SETTINGS.wakeWordEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.alwaysOnMicrophone).toBe(false);
  });

  test("texts take the name they are given", () => {
    expect(translate("fr", "jarvisCommandCenter", { name: "Alfred" })).toBe("Centre de commandement Alfred");
    expect(translate("en", "jarvisIsReady", { name: "Alfred" })).toBe("Your assistant Alfred is ready");
    expect(translate("fr", "jarvisPlaceholder", { name: "Alfred" })).toBe(
      "Donnez un ordre à Alfred en français ou en anglais…"
    );
    expect(translate("fr", "jarvisRequestFailed", { name: "Alfred" })).toBe("Échec de la requête à Alfred.");
    expect(translate("en", "jarvisConversation", { name: "Alfred" })).toBe("Alfred conversation");
    expect(translate("fr", "wakeWordEnabled", { name: DEFAULT_SETTINGS.assistantName })).toBe(
      "Réveiller par « hello Jarvis »"
    );
    expect(translate("en", "wakeWordEnabled", { name: "Alfred" })).toBe("Wake with “hello Alfred”");
    expect(translate("fr", "mood_standby")).toBe("En veille");
    expect(translate("en", "mood_standby")).toBe("Standing by");
  });

  test("no text still hardcodes the name, both languages hold the new keys, and none uses a long dash", () => {
    const newKeys: TKey[] = [
      "assistantName",
      "assistantNameHint",
      "wakeWordEnabled",
      "wakeWordHint",
      "mood_standby",
      "jarvisCommandCenter",
      "jarvisIsReady",
      "jarvisPlaceholder",
      "askJarvis",
      "jarvisRequestFailed",
      "jarvisConversation",
    ];
    for (const lang of ["fr", "en"] as const) {
      for (const value of Object.values(dict[lang])) {
        expect(value.includes("Jarvis"), `${lang}: ${value}`).toBe(false);
      }
      for (const key of newKeys) {
        expect(dict[lang][key], `${lang} ${key}`).toBeDefined();
        expect(dict[lang][key]).not.toMatch(/[\u2013\u2014]/);
      }
    }
    expect(dict.fr.jarvisProviderLabel).toBe("Fournisseur de l'assistant");
    expect(dict.en.jarvisModelLabel).toBe("Assistant model");
  });
});

describe("the three modes of the voice", () => {
  test("the names change, and Qwen3-TTS joins them", () => {
    expect(dict.fr.localVoice).toBe("Voix du Mac");
    expect(dict.fr.qwenVoice).toBe("Qwen3-TTS");
    expect(dict.fr.cloudVoice).toBe("En ligne");
    expect(dict.en.localVoice).toBe("Mac voice");
    expect(dict.en.qwenVoice).toBe("Qwen3-TTS");
    expect(dict.en.cloudVoice).toBe("Cloud");
  });
});

describe("the voice of the page", () => {
  test("the paths of the audio of the tab are built from checked names alone", () => {
    expect(ttsDraftAudioPath("42-fr")).toBe("/api/tts/drafts/42-fr.wav");
    expect(ttsDraftAudioPath("0-fr")).toBeNull();
    expect(ttsDraftAudioPath("42-xx")).toBeNull();
    expect(ttsDraftAudioPath("../settings")).toBeNull();
    expect(ttsVoiceSamplePath("9f8b7c1e-2d3a-4e5f-6a7b-8c9d0e1f2a3b")).toBe(
      "/api/tts/voices/9f8b7c1e-2d3a-4e5f-6a7b-8c9d0e1f2a3b/sample.wav",
    );
    expect(ttsVoiceSamplePath("../settings")).toBeNull();
  });

  test("in a plain browser the engine speaks when Qwen3-TTS is chosen", () => {
    expect(browserSpeaksWithEngine("local")).toBe(false);
    expect(browserSpeaksWithEngine("cloud")).toBe(false);
    expect(browserSpeaksWithEngine("qwen")).toBe(!isNativeShellAvailable());
  });

  describe("the replies and the previews of the engine in the page", () => {
    /** A stand-in Audio: play returns a promise the test settles with end(), pause breaks it. */
    class FakeAudio {
      static all: FakeAudio[] = [];
      url: string;
      paused = true;
      onended: (() => void) | null = null;
      onpause: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private readonly playPromise: Promise<void>;
      private settlePlay: (() => void) | null = null;
      private breakPlay: ((reason: Error) => void) | null = null;

      constructor(url: string) {
        this.url = url;
        this.playPromise = new Promise<void>((resolve, reject) => {
          this.settlePlay = resolve;
          this.breakPlay = reject;
        });
        // The code under test catches the rejection; this guard keeps the rest of the run safe.
        this.playPromise.catch(() => undefined);
        FakeAudio.all.push(this);
      }

      play(): Promise<void> {
        this.paused = false;
        return this.playPromise;
      }

      pause(): void {
        const wasPlaying = !this.paused;
        this.paused = true;
        if (wasPlaying) {
          this.breakPlay?.(new Error("interrupted"));
          this.onpause?.();
        }
      }

      /** The test ends the sound: the promise of play settles, then ended fires. */
      end(): void {
        this.settlePlay?.();
        this.paused = true;
        this.onended?.();
      }
    }

    let fetchBodies: string[] = [];
    let pausedAtFetch: boolean[] = [];
    let objectUrlsMade = 0;
    let objectUrlsRevoked = 0;
    let savedAudio: unknown;
    let savedFetch: unknown;
    let savedWindow: unknown;
    let savedCreate: typeof URL.createObjectURL;
    let savedRevoke: typeof URL.revokeObjectURL;

    const tick = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));
    const until = async (condition: () => boolean): Promise<void> => {
      for (let i = 0; i < 100 && !condition(); i += 1) await tick();
      expect(condition(), "the awaited state never came").toBe(true);
    };

    const installStandIns = () => {
      FakeAudio.all = [];
      fetchBodies = [];
      pausedAtFetch = [];
      objectUrlsMade = 0;
      objectUrlsRevoked = 0;
      const scope = globalThis as unknown as Record<string, unknown>;
      savedAudio = scope.Audio;
      savedFetch = scope.fetch;
      savedWindow = scope.window;
      savedCreate = URL.createObjectURL;
      savedRevoke = URL.revokeObjectURL;
      scope.Audio = FakeAudio;
      scope.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = typeof init?.body === "string" ? init.body : "";
        fetchBodies.push(body);
        // Noted when the download runs: every Audio so far must already be paused.
        pausedAtFetch.push(FakeAudio.all.every((audio) => audio.paused));
        return new Response(new Blob([new Uint8Array([1, 0, 2, 0])], { type: "audio/wav" }), {
          status: 200,
        });
      }) as typeof fetch;
      URL.createObjectURL = (() => {
        objectUrlsMade += 1;
        return `blob:url-${objectUrlsMade}`;
      }) as typeof URL.createObjectURL;
      URL.revokeObjectURL = (() => {
        objectUrlsRevoked += 1;
      }) as typeof URL.revokeObjectURL;
      scope.window = { location: { protocol: "http:", origin: "http://127.0.0.1:47321" } };
    };

    const restoreGlobals = () => {
      const scope = globalThis as unknown as Record<string, unknown>;
      scope.Audio = savedAudio;
      scope.fetch = savedFetch;
      scope.window = savedWindow;
      URL.createObjectURL = savedCreate;
      URL.revokeObjectURL = savedRevoke;
    };

    beforeEach(installStandIns);
    afterEach(restoreGlobals);

    test("a second reply cancels the first", async () => {
      const first = speakReplyInBrowser("Phrase une. Phrase deux.", "fr", "qwen");
      await until(() => FakeAudio.all.length >= 1);
      expect(fetchBodies.length).toBe(1);
      const second = speakReplyInBrowser("Autre reponse.", "fr", "qwen");
      await until(() => FakeAudio.all.length >= 2);
      FakeAudio.all[1]!.end();
      await Promise.all([first, second]);
      // Two downloads alone: the first sentence of the first reply, the sentence of the second.
      expect(fetchBodies.length).toBe(2);
      expect(fetchBodies[0]).toContain("Phrase une");
      expect(fetchBodies[1]).toContain("Autre reponse");
      // The second sentence of the first reply never got a sound nor an object URL.
      expect(objectUrlsMade).toBe(2);
      expect(objectUrlsRevoked).toBe(2);
    });

    test("a stop ends the reply of the engine", async () => {
      const reply = speakReplyInBrowser("Phrase une. Phrase deux.", "fr", "qwen");
      await until(() => FakeAudio.all.length >= 1);
      expect(FakeAudio.all[0]!.paused).toBe(false);
      stopSpeakingViaShellOrBrowser();
      await reply;
      // The loop ended without a second synthesis, the sound is paused, its URL revoked.
      expect(fetchBodies.length).toBe(1);
      expect(FakeAudio.all[0]!.paused).toBe(true);
      expect(objectUrlsMade).toBe(1);
      expect(objectUrlsRevoked).toBe(1);
    });

    test("a preview pauses the previous one before it fetches", async () => {
      const firstPreview = playTtsAudioViaShellOrBrowser("/api/tts/voices/abc123/sample.wav");
      await until(() => FakeAudio.all.length >= 1);
      expect(FakeAudio.all[0]!.paused).toBe(false);
      const secondPreview = playTtsAudioViaShellOrBrowser("/api/tts/drafts/7-en.wav");
      await until(() => FakeAudio.all.length >= 2);
      // The stand-in fetch noted: when the second download ran, the first preview was paused.
      expect(pausedAtFetch).toEqual([true, true]);
      expect(FakeAudio.all[0]!.paused).toBe(true);
      expect(FakeAudio.all[1]!.paused).toBe(false);
      FakeAudio.all[1]!.end();
      await Promise.all([firstPreview, secondPreview]);
      expect(objectUrlsMade).toBe(2);
      expect(objectUrlsRevoked).toBe(2);
    });

    test("the stop of the page ends a preview that plays", async () => {
      const preview = playTtsAudioViaShellOrBrowser("/api/tts/voices/abc123/sample.wav");
      await until(() => FakeAudio.all.length >= 1);
      expect(FakeAudio.all[0]!.paused).toBe(false);
      stopSpeakingViaShellOrBrowser();
      await tick();
      // Paused at once, its object URL revoked, as the shell stops its own preview.
      expect(FakeAudio.all[0]!.paused).toBe(true);
      expect(objectUrlsMade).toBe(1);
      expect(objectUrlsRevoked).toBe(1);
      await preview;
    });

    test("a reply ends the preview that plays", async () => {
      const preview = playTtsAudioViaShellOrBrowser("/api/tts/voices/abc123/sample.wav");
      await until(() => FakeAudio.all.length >= 1);
      expect(FakeAudio.all[0]!.paused).toBe(false);
      const reply = speakReplyInBrowser("Une reponse.", "fr", "qwen");
      await until(() => FakeAudio.all.length >= 2);
      // The preview is paused before the sentence of the reply is fetched: the reply takes the floor.
      expect(FakeAudio.all[0]!.paused).toBe(true);
      expect(pausedAtFetch[1]).toBe(true);
      FakeAudio.all[1]!.end();
      await Promise.all([preview, reply]);
      expect(fetchBodies.length).toBe(2);
      expect(objectUrlsMade).toBe(2);
      expect(objectUrlsRevoked).toBe(2);
    });

    test("a refusal of the daemon keeps its code and its status", async () => {
      const scope = globalThis as unknown as Record<string, unknown>;
      scope.fetch = (async () =>
        new Response(JSON.stringify({ error: "The draft 42-fr is gone.", code: "draft_missing" }), { status: 404 })) as typeof fetch;
      const refused = await api.keepTtsVoice("Grave", "42-fr").then(
        () => null,
        (error: unknown) => error as Error & { status?: number; code?: string },
      );
      expect(refused).not.toBeNull();
      expect(refused!.message).toBe("The draft 42-fr is gone.");
      expect(refused!.status).toBe(404);
      expect(refused!.code).toBe("draft_missing");
      expect(ttsFailureKey(refused)).toBe("ttsRefusedDraftMissing");
    });
  });
});
