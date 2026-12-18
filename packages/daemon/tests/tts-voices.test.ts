import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThinnyDatabase } from "../src/db";
import { TtsVoiceStore, descriptionProblem, isTtsVoiceId, voiceNameProblem } from "../src/tts-voices";

describe("the created voices", () => {
  test("a name and a description pass or are refused", () => {
    expect(voiceNameProblem("Ma voix")).toBeNull();
    expect(voiceNameProblem("  ")).toBe("the name must have 1 to 40 characters");
    expect(voiceNameProblem("x".repeat(41))).toBe("the name must have 1 to 40 characters");
    expect(descriptionProblem("Une voix grave.")).toBeNull();
    expect(descriptionProblem("")).toBe("the description must have 1 to 400 characters");
  });

  test("a draft is written, read, kept under a name, listed, and forgotten", async () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      const audio = new Uint8Array(44);
      const draft = store.writeDraft({ seed: 77, language: "fr", audio, description: "Une voix grave.", createdAt: "2026-12-17T10:00:00.000Z" });
      expect(draft).toBe("77-fr");
      expect(new Uint8Array(readFileSync(store.draftWavPath("77-fr")!))).toEqual(audio);
      expect(store.draftMeta("77-fr")).toEqual({ seed: 77, description: "Une voix grave.", language: "fr", createdAt: "2026-12-17T10:00:00.000Z" });
      expect(store.draftMeta("../77-fr")).toBeNull();
      expect(store.draftMeta("78-fr")).toBeNull();

      const voice = await store.create({ name: "Grave", draft: "77-fr", now: "2026-12-17T10:05:00.000Z" });
      expect(voice).toMatchObject({ name: "Grave", description: "Une voix grave.", language: "fr", seed: 77, createdAt: "2026-12-17T10:05:00.000Z" });
      expect(store.draftWavPath("77-fr")).toBeNull();
      expect(new Uint8Array(readFileSync(store.samplePath(voice.id)!))).toEqual(audio);
      expect(db.listTtsVoices().map((v) => v.id)).toEqual([voice.id]);
      expect(store.list()).toHaveLength(1);

      await expect(store.create({ name: "Encore", draft: "77-fr" })).rejects.toMatchObject({ code: "draft_missing" });
      await expect(store.create({ name: "  ", draft: "78-fr" })).rejects.toMatchObject({ code: "bad_request" });

      expect(await store.remove(voice.id)).toBe(true);
      expect(existsSync(join(home, "tts", "voices", `${voice.id}.wav`))).toBe(false);
      expect(db.listTtsVoices()).toEqual([]);
      expect(await store.remove(voice.id)).toBe(false);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("the drafts older than a day are deleted, the others stay", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      const now = Date.parse("2026-12-17T12:00:00.000Z");
      store.writeDraft({ seed: 1, language: "fr", audio: new Uint8Array(4), description: "a", createdAt: new Date(now - 25 * 3600_000).toISOString() });
      store.writeDraft({ seed: 2, language: "en", audio: new Uint8Array(4), description: "b", createdAt: new Date(now - 3600_000).toISOString() });
      expect(store.cleanDrafts(now)).toBe(1);
      expect(store.draftMeta("1-fr")).toBeNull();
      expect(store.draftMeta("2-en")).not.toBeNull();
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("the store makes its folders again before it writes", async () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      // An outside hand removed the three folders while the daemon ran.
      rmSync(join(home, "tts"), { recursive: true, force: true });
      const draft = store.writeDraft({ seed: 9, language: "fr", audio: new Uint8Array(44), description: "Retour.", createdAt: "2026-12-18T01:00:00.000Z" });
      expect(draft).toBe("9-fr");
      const voice = await store.create({ name: "Retour", draft: "9-fr", now: "2026-12-18T01:01:00.000Z" });
      expect(voice).toMatchObject({ name: "Retour", description: "Retour.", seed: 9 });
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("an id that is not a UUID is refused before the base or the disk", async () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      // A row and a sample of an id the store would never draw itself.
      db.createTtsVoice({ id: "abc", name: "Etrange", description: "x", language: "fr", seed: 1, createdAt: "2026-12-18T01:00:00.000Z" });
      mkdirSync(join(home, "tts", "voices"), { recursive: true });
      writeFileSync(join(home, "tts", "voices", "abc.wav"), Buffer.alloc(4));
      expect(isTtsVoiceId("abc")).toBe(false);
      expect(isTtsVoiceId("../../etc/passwd")).toBe(false);
      expect(isTtsVoiceId("abc/def")).toBe(false);
      for (const bad of ["../../etc/passwd", "abc", "abc/def"]) {
        expect(await store.remove(bad)).toBe(false);
        expect(store.samplePath(bad)).toBeNull();
      }
      // Nothing was deleted: the strange row and its file are still there.
      expect(db.listTtsVoices().map((v) => v.id)).toEqual(["abc"]);
      expect(existsSync(join(home, "tts", "voices", "abc.wav"))).toBe(true);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("a sidecar that does not hold a draft is refused", async () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      const drafts = join(home, "tts", "drafts");
      mkdirSync(drafts, { recursive: true });
      writeFileSync(join(drafts, "11-fr.wav"), Buffer.alloc(44));
      writeFileSync(join(drafts, "11-fr.json"), '{"x":1}');
      writeFileSync(join(drafts, "12-en.wav"), Buffer.alloc(44));
      writeFileSync(join(drafts, "12-en.json"), "[]");
      writeFileSync(join(drafts, "13-fr.wav"), Buffer.alloc(44));
      writeFileSync(join(drafts, "13-fr.json"), '{"seed":"x","description":3,"language":"de","createdAt":9}');
      expect(store.draftMeta("11-fr")).toBeNull();
      expect(store.draftMeta("12-en")).toBeNull();
      expect(store.draftMeta("13-fr")).toBeNull();
      await expect(store.create({ name: "Corrompue", draft: "11-fr" })).rejects.toMatchObject({ code: "draft_missing" });
      // The WAV of a corrupted draft is left alone: cleanDrafts, not create, decides of its fate.
      expect(existsSync(join(drafts, "11-fr.wav"))).toBe(true);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("the wavs of tmp that nobody took go away after an hour, the fresh and the strange ones stay", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      const tmp = join(home, "tts", "tmp");
      mkdirSync(tmp, { recursive: true });
      const now = Date.parse("2026-12-18T12:00:00.000Z");
      const old = join(tmp, "req-old.wav");
      writeFileSync(old, Buffer.alloc(10));
      utimesSync(old, new Date(now - 2 * 3600_000), new Date(now - 2 * 3600_000));
      const fresh = join(tmp, "req-new.wav");
      writeFileSync(fresh, Buffer.alloc(10));
      utimesSync(fresh, new Date(now - 60_000), new Date(now - 60_000));
      const strange = join(tmp, "strange name!.wav");
      writeFileSync(strange, Buffer.alloc(10));
      utimesSync(strange, new Date(now - 2 * 3600_000), new Date(now - 2 * 3600_000));
      expect(store.cleanDrafts(now)).toBe(0);
      expect(existsSync(old)).toBe(false);
      expect(existsSync(fresh)).toBe(true);
      expect(existsSync(strange)).toBe(true);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("a folder where a file was expected is left alone, and the walk goes on", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-tts-voices-"));
    const db = new ThinnyDatabase(":memory:");
    const store = new TtsVoiceStore(db, join(home, "tts"));
    try {
      const now = Date.parse("2026-12-18T12:00:00.000Z");
      const twoHoursAgo = new Date(now - 2 * 3600_000);
      // A folder named like a wav of tmp and a folder in place of the wav of a draft: no code of
      // the engine makes one, a hand can.
      const folder = join(home, "tts", "tmp", "req-folder.wav");
      mkdirSync(folder, { recursive: true });
      utimesSync(folder, twoHoursAgo, twoHoursAgo);
      const old = join(home, "tts", "tmp", "req-old.wav");
      writeFileSync(old, Buffer.alloc(10));
      utimesSync(old, twoHoursAgo, twoHoursAgo);
      store.writeDraft({ seed: 78, language: "fr", audio: new Uint8Array(44), description: "Une voix grave.", createdAt: "2026-12-17T10:00:00.000Z" });
      const draftWav = store.draftWavPath("78-fr")!;
      rmSync(draftWav);
      mkdirSync(draftWav);
      // The cleanup goes to its end: the expired draft and the old wav of tmp go, the folders stay.
      expect(store.cleanDrafts(now)).toBe(1);
      expect(existsSync(join(home, "tts", "drafts", "78-fr.json"))).toBe(false);
      expect(existsSync(draftWav)).toBe(true);
      expect(existsSync(old)).toBe(false);
      expect(existsSync(folder)).toBe(true);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });
});
