import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { isRemotePathAllowed } from "../src/remote-access";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import type { TtsVoiceStore } from "../src/tts-voices";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the settings of the voice", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("the three fields are read with their defaults and refused when wrong", async () => {
    server = await startQuietServer();
    const settings = ((await (await server.call("GET", "/api/settings")).json()) as { settings: { voiceMode: string; ttsVoice: string; ttsInstruct: string } }).settings;
    expect(settings).toMatchObject({ voiceMode: "local", ttsVoice: "preset:vivian", ttsInstruct: "" });
    const ok = await server.call("PATCH", "/api/settings", { voiceMode: "qwen", ttsVoice: "preset:ryan", ttsInstruct: "Calme." });
    expect(ok.status).toBe(200);
    expect(server.db.getSettings()).toMatchObject({ voiceMode: "qwen", ttsVoice: "preset:ryan", ttsInstruct: "Calme." });
    const bad = await server.call("PATCH", "/api/settings", { ttsVoice: "preset:nobody" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe("Unknown voice: preset:nobody");
    expect(server.db.getSettings().ttsVoice).toBe("preset:ryan");
  });

  test("a patch of the settings is refused with the name of its first refused setting", async () => {
    server = await startQuietServer();
    // An unknown key is refused with its name.
    const unknown = await server.call("PATCH", "/api/settings", { notASetting: 1 });
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: string }).error).toBe("Unknown setting: notASetting");
    // A value of the wrong kind is refused with the name of the setting.
    const wrongKind = await server.call("PATCH", "/api/settings", { remoteAccessPort: "high" });
    expect(wrongKind.status).toBe(400);
    expect(((await wrongKind.json()) as { error: string }).error).toBe("remoteAccessPort must be a number");
    // The enums the route has always refused keep their refusal, with the setting named.
    const badMode = await server.call("PATCH", "/api/settings", { subagentContextMode: "invalid" });
    expect(badMode.status).toBe(400);
    expect(((await badMode.json()) as { error: string }).error).toBe("subagentContextMode must be all or delegated");
    // A wrong value of Computer Use is not refused: the settings normalize it as before.
    const badValue = await server.call("PATCH", "/api/settings", { computerUseMode: "turbo", deciderMode: "magic" });
    expect(badValue.status).toBe(200);
    expect(server.db.getSettings().computerUseMode).toBe("live");
    expect(server.db.getSettings().deciderMode).toBe("model");
    // A valid patch answers as before.
    const valid = await server.call("PATCH", "/api/settings", { language: "en", hooksEnabled: false });
    expect(valid.status).toBe(200);
    expect(server.db.getSettings().language).toBe("en");
    expect(server.db.getSettings().hooksEnabled).toBe(false);
  });

  test("a phone is refused everything under /api/tts", async () => {
    server = await startQuietServer();
    expect(isRemotePathAllowed("GET", "/api/tts")).toBe(false);
    expect(isRemotePathAllowed("POST", "/api/tts/synthesize")).toBe(false);
    expect(isRemotePathAllowed("GET", "/api/settings")).toBe(true);
  });

  test("a daemon without an engine on a base in memory keeps the voice out of the home of the owner", async () => {
    const db = new ThinnyDatabase(":memory:");
    const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, buildStamp: null });
    const handle = await createDaemonServer({ port: 0, writeDaemonJson: false, uiDir: "", orchestrator, computerUseSocket: false, connectorsIdleMs: 50 });
    try {
      const voices = handle.tts.voices as TtsVoiceStore;
      expect(handle.tts.home.startsWith(homedir())).toBe(false);
      expect(voices.dir.startsWith(homedir())).toBe(false);
    } finally {
      await handle.stop();
    }
  });

  // Of the real home this test reads one thing alone: whether the environment of the engine of the
  // owner exists (a read, never a write). The cache of the models is redirected to an empty folder
  // of a temporary one, so the real hub is never walked.
  test("a daemon without an engine on a base on disk keeps the voices next to its base, and reads the engine in the home", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-tts-disk-"));
    const realHub = process.env.HF_HUB_CACHE;
    const fakeHome = mkdtempSync(join(tmpdir(), "thinny-tts-home-"));
    process.env.HF_HUB_CACHE = join(fakeHome, "hub");
    let handle: DaemonServerHandle | null = null;
    try {
      const db = new ThinnyDatabase(join(dir, "x.sqlite"));
      const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, buildStamp: null });
      handle = await createDaemonServer({ port: 0, writeDaemonJson: false, uiDir: "", orchestrator, computerUseSocket: false, connectorsIdleMs: 50 });
      const voices = handle.tts.voices as TtsVoiceStore;
      expect(voices.dir).toBe(join(dir, "tts"));
      expect(voices.dir.startsWith(homedir())).toBe(false);
      // The engine of the voice is read in the home when the base is on the disk, and the hub it
      // walks is the empty one: no model of it is on the disk.
      expect(handle.tts.home.startsWith(homedir())).toBe(true);
      expect(handle.tts.status().models.base.present).toBe(false);
    } finally {
      if (realHub === undefined) delete process.env.HF_HUB_CACHE;
      else process.env.HF_HUB_CACHE = realHub;
      await handle?.stop();
      rmSync(dir, { recursive: true, force: true });
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});
