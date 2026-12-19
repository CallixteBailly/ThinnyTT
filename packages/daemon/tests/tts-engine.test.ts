import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TTS_REFERENCE_TEXT } from "@thinnytt/shared";
import { TtsError, validateTtsSettingsPatch } from "../src/tts";
import { WORKER_SOURCE_PATH } from "../src/tts-worker-source";
import { makeTtsEngine } from "./support/ttsEngine";

afterEach(() => delete process.env.HF_HUB_CACHE);

describe("the engine of Qwen3-TTS", () => {
  test("not installed: the state is missing and a synthesis is refused with engine_missing", async () => {
    const { engine, cleanup } = makeTtsEngine();
    try {
      expect(engine.status()).toMatchObject({ state: "missing", environment: false, worker: "stopped", voiceAvailable: false });
      await expect(engine.speak("Bonjour.", { language: "fr" })).rejects.toMatchObject({ code: "engine_missing", status: 503 });
    } finally {
      await engine.stop();
      cleanup();
    }
  });

  test("a preset voice goes to CustomVoice with the instruction of the settings and a seed", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      made.settings.ttsVoice = "preset:serena";
      made.settings.ttsInstruct = "Calme et clair.";
      const result = await made.engine.speak("Bonjour.", { language: "fr" });
      expect(result.durationMs).toBe(100);
      expect(result.sampleRate).toBe(24000);
      expect(result.model).toBe("custom_voice");
      expect(made.fake.requests.find((r) => r.method === "synthesize")?.params).toMatchObject({
        model: "custom_voice", text: "Bonjour.", language: "French", speaker: "serena", instruct: "Calme et clair.", seed: 4242,
      });
      expect(made.engine.status()).toMatchObject({ state: "ready", resident: ["custom_voice"], worker: "ready", queued: 0 });
      expect(existsSync(made.fake.lastWrittenPath!)).toBe(false); // the audio is read, then deleted
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("the model of another voice is asked before its synthesis; a model missing answers model_missing", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      // The id has the shape the store draws itself: a voice of another shape is refused earlier.
      const id = "ab12ab12-ab12-ab12-ab12-ab12ab12ab12";
      made.settings.ttsVoice = `designed:${id}`;
      await expect(made.engine.speak("Bonjour.", { language: "fr" })).rejects.toMatchObject({ code: "not_found", status: 404 });
      made.seedVoice({ id });
      await expect(made.engine.speak("Bonjour.", { language: "fr" })).rejects.toMatchObject({ code: "model_missing", status: 503 });
      expect(made.fake.requests.some((r) => r.method === "synthesize")).toBe(false);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("an attempt is kept as a draft with its seed, and spoken again from the draft", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["voice_design", "base"]);
      const draft = await made.engine.design("Une voix grave.", "fr");
      expect(draft.seed).toBe(4242);
      expect(draft.draft).toBe("4242-fr");
      expect(made.voices.draftMeta("4242-fr")).toMatchObject({ seed: 4242, description: "Une voix grave.", language: "fr" });
      expect(made.fake.requests.find((r) => r.method === "synthesize")?.params).toMatchObject({
        model: "voice_design", language: "French", instruct: "Une voix grave.", seed: 4242,
      });
      expect(readFileSync(made.voices.draftWavPath("4242-fr")!).length).toBeGreaterThan(40);
      await made.engine.speak("Un essai plus long.", { language: "fr", draft: "4242-fr" });
      const clone = made.fake.requests.filter((r) => r.method === "synthesize")[1]?.params;
      expect(clone).toMatchObject({ model: "base", language: "French", text: "Un essai plus long." });
      expect(clone?.refText).toBe(TTS_REFERENCE_TEXT.fr);
      expect(String(clone?.refAudio).endsWith(join("drafts", "4242-fr.wav"))).toBe(true);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("the requests wait their turn, and beyond eight the caller is told engine_busy", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      made.fake.delayMs = 30;
      const calls = Array.from({ length: 11 }, (_, i) =>
        made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text: `Phrase ${i}.`, language: "fr" }),
      );
      const settled = await Promise.allSettled(calls);
      const refused = settled.filter((s) => s.status === "rejected") as PromiseRejectedResult[];
      expect(refused.length).toBe(2);
      expect(refused.every((s) => (s.reason as TtsError).code === "engine_busy")).toBe(true);
      expect(made.engine.status().queued).toBe(0);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("a worker that dies fails its request with worker_failed, and the next request starts a worker again", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      made.fake.exitOnNext = true;
      await expect(
        made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text: "Une.", language: "fr" }),
      ).rejects.toMatchObject({ code: "worker_failed", status: 503 });
      const result = await made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text: "Deux.", language: "fr" });
      expect(result.durationMs).toBe(100);
      expect(made.starts).toBe(2);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("a worker that cannot be started fails its request with worker_failed, and the next one too", async () => {
    const made = makeTtsEngine({
      spawn: () => {
        throw new Error("no python");
      },
    });
    try {
      made.markReady(["custom_voice"]);
      const request = (text: string) => made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text, language: "fr" });
      await expect(request("Une.")).rejects.toMatchObject({ code: "worker_failed", status: 503 });
      await expect(request("Deux.")).rejects.toMatchObject({ code: "worker_failed", status: 503 });
      expect(made.engine.status().queued).toBe(0);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  }, 5_000);

  test("a start that fails fails the request in course and the whole queue at once, and the next one after it", async () => {
    const made = makeTtsEngine({
      spawn: () => {
        throw new Error("no python");
      },
    });
    // A request that hangs fails the test through this short timer instead of the engine's own.
    const hang = (ms: number) => new Promise((_, reject) => setTimeout(() => reject(new Error("the request hung")), ms));
    try {
      made.markReady(["custom_voice"]);
      // Two requests at once: one is being answered, the other waits its turn behind it.
      const first = made.engine.speak("Une.", { language: "fr" });
      const second = made.engine.speak("Deux.", { language: "fr" });
      const settled = await Promise.allSettled([Promise.race([first, hang(1_000)]), Promise.race([second, hang(1_000)])]);
      for (const outcome of settled) {
        if (outcome.status !== "rejected") {
          throw new Error("the request did not reject");
        }
        expect(outcome.reason).toMatchObject({ code: "worker_failed", status: 503 });
      }
      // A repaired spawner would be a new start; with this one the next request fails the same way.
      await expect(made.engine.speak("Trois.", { language: "fr" })).rejects.toMatchObject({ code: "worker_failed", status: 503 });
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  }, 5_000);

  test("a request that succeeds clears the error of a crash storm, and a failed one leaves the state alone", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      // Three workers die within the window: the engine lands in the state error.
      for (const text of ["Une.", "Deux.", "Trois."]) {
        made.fake.exitOnNext = true;
        await expect(
          made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text, language: "fr" }),
        ).rejects.toMatchObject({ code: "worker_failed", status: 503 });
      }
      expect(made.engine.status().state).toBe("error");
      expect(made.engine.status().error).not.toBeNull();
      // The poison is consumed by the death of each worker: the next one is born healthy.
      made.fake.exitOnNext = false;
      // A request that succeeds says the engine works: the stale error goes, the state comes back.
      const result = await made.engine.speak("Bonjour.", { language: "fr" });
      expect(result.model).toBe("custom_voice");
      expect(made.engine.status().state).toBe("ready");
      expect(made.engine.status().error).toBeNull();
      // A failed synthesis is carried by its response alone: the state does not move.
      await expect(made.engine.speak("", { language: "fr" })).rejects.toMatchObject({ code: "bad_request" });
      expect(made.engine.status().state).toBe("ready");
      expect(made.engine.status().error).toBeNull();
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("the worker is started from a real file under the home of the engine, written from the embedded source", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      await made.engine.speak("Bonjour.", { language: "fr" });
      expect(made.scripts).toHaveLength(1);
      expect(made.scripts[0]).toBe(join(made.engine.home, "qwen_worker.py"));
      expect(readFileSync(made.scripts[0]!, "utf8")).toBe(await Bun.file(WORKER_SOURCE_PATH).text());
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("a worker file of another age on the disk is rewritten before the start", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      mkdirSync(made.engine.home, { recursive: true });
      writeFileSync(join(made.engine.home, "qwen_worker.py"), "// stale worker of an older app");
      await made.engine.speak("Bonjour.", { language: "fr" });
      expect(readFileSync(join(made.engine.home, "qwen_worker.py"), "utf8")).toBe(await Bun.file(WORKER_SOURCE_PATH).text());
      expect(made.fake.requests.some((r) => r.method === "hello")).toBe(true);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("a request that hangs ends in timeout and the worker is killed", async () => {
    const made = makeTtsEngine({ requestTimeoutMs: 50 });
    try {
      made.markReady(["custom_voice"]);
      made.fake.hangNext = true;
      await expect(
        made.engine.synthesize({ kind: "preset", speaker: "vivian", instruct: null, text: "Une.", language: "fr" }),
      ).rejects.toMatchObject({ code: "timeout", status: 504 });
      expect(made.killed).toBe(true);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("the models leave after the idle time, and prewarm loads the model of the current voice alone", async () => {
    const made = makeTtsEngine({ idleUnloadMs: 40 });
    try {
      made.markReady(["custom_voice"]);
      made.settings.voiceMode = "qwen";
      made.settings.ttsVoice = "preset:ryan";
      await made.engine.prewarm();
      expect(made.fake.requests.some((r) => r.method === "load" && r.params.model === "custom_voice")).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(made.fake.requests.some((r) => r.method === "unload")).toBe(true);
      expect(made.engine.status().resident).toEqual([]);
      made.settings.voiceMode = "local";
      await made.engine.prewarm();
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("a bad text, a bad draft and a bad voice are refused before anything is asked", async () => {
    const made = makeTtsEngine();
    try {
      made.markReady(["custom_voice"]);
      await expect(made.engine.speak("", { language: "fr" })).rejects.toMatchObject({ code: "bad_request", status: 400 });
      await expect(made.engine.speak("x".repeat(1001), { language: "fr" })).rejects.toMatchObject({ code: "bad_request" });
      await expect(made.engine.speak("Bonjour.", { language: "fr", draft: "../etc" })).rejects.toMatchObject({ code: "bad_request" });
      await expect(made.engine.speak("Bonjour.", { language: "fr", draft: "7-fr" })).rejects.toMatchObject({ code: "draft_missing", status: 404 });
      await expect(made.engine.speak("Bonjour.", { language: "fr", voice: "designed:nope" })).rejects.toMatchObject({ code: "not_found", status: 404 });
      await expect(made.engine.design("", "fr")).rejects.toMatchObject({ code: "bad_request" });
      expect(made.fake.requests.filter((r) => r.method === "synthesize")).toHaveLength(0);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });

  test("the engine stops and answers its status once its base is closed", async () => {
    const made = makeTtsEngine();
    try {
      made.db.close();
      await expect(made.engine.stop()).resolves.toBeUndefined();
      expect(made.engine.status()).toBeObject();
      expect(made.engine.status().worker).toBe("stopped");
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  });
});

describe("the settings of the voice", () => {
  test("a patch passes or is refused in one sentence", () => {
    expect(validateTtsSettingsPatch({})).toBeNull();
    expect(validateTtsSettingsPatch({ voiceMode: "qwen", ttsVoice: "preset:serena", ttsInstruct: "Calme." })).toBeNull();
    expect(validateTtsSettingsPatch({ voiceMode: "cloud" })).toBeNull();
    expect(validateTtsSettingsPatch({ ttsVoice: "designed:ab12" })).toBeNull();
    expect(validateTtsSettingsPatch({ voiceMode: "shout" })).toBe("voiceMode must be local, qwen or cloud");
    expect(validateTtsSettingsPatch({ ttsVoice: "preset:nobody" })).toBe("Unknown voice: preset:nobody");
    expect(validateTtsSettingsPatch({ ttsVoice: 4 })).toBe("ttsVoice must be a text");
    expect(validateTtsSettingsPatch({ ttsInstruct: "x".repeat(201) })).toBe("ttsInstruct is longer than 200 characters");
  });
});
