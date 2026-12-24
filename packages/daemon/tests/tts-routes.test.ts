import { afterEach, describe, expect, test } from "bun:test";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer } from "../src/server";
import { QuietAdapter, startQuietServer, type QuietServer } from "./support/quietServer";
import { makeTtsEngine } from "./support/ttsEngine";

describe("the routes of the voice", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("the state of the engine, then a synthesis refused while nothing is installed", async () => {
    server = await startQuietServer();
    const status = ((await (await server.call("GET", "/api/tts")).json()) as { status: { state: string; models: Record<string, unknown>; voices: unknown[] } }).status;
    expect(status.state).toBe("missing");
    expect(Object.keys(status.models).sort()).toEqual(["base", "custom_voice", "voice_design"]);
    expect(status.voices).toEqual([]);
    const refused = await server.call("POST", "/api/tts/synthesize", { text: "Bonjour." });
    expect(refused.status).toBe(503);
    expect(((await refused.json()) as { code: string }).code).toBe("engine_missing");
    expect((await server.call("POST", "/api/tts/synthesize", { text: "" })).status).toBe(400);
    expect((await server.call("POST", "/api/tts/synthesize", { text: "x".repeat(1001) })).status).toBe(400);
  });

  test("a sentence with the current voice, an attempt, its audio, and the attempt kept", async () => {
    server = await startQuietServer();
    server.markTtsReady(["voice_design", "base"]);
    server.db.updateSettings({ voiceMode: "qwen", ttsVoice: "preset:serena", ttsInstruct: "Calme." });
    const spoken = await server.call("POST", "/api/tts/synthesize", { text: "Bonjour.", language: "fr" });
    expect(spoken.status).toBe(200);
    expect(spoken.headers.get("content-type")).toContain("audio/wav");
    expect(Number(spoken.headers.get("x-thinny-tts-duration-ms"))).toBeGreaterThan(0);
    expect((await spoken.arrayBuffer()).byteLength).toBeGreaterThan(40);
    expect(server.ttsFake.requests.find((r) => r.method === "synthesize")?.params).toMatchObject({ speaker: "serena", instruct: "Calme.", language: "French" });

    const attempt = await server.call("POST", "/api/tts/design", { description: "Une voix grave.", language: "fr" });
    expect(attempt.status).toBe(201);
    const draft = (await attempt.json()) as { draft: string; seed: number; durationMs: number };
    expect(draft.draft).toMatch(/^[1-9][0-9]*-fr$/);
    const audio = await server.call("GET", `/api/tts/drafts/${draft.draft}.wav`);
    expect(audio.headers.get("content-type")).toContain("audio/wav");
    expect((await server.call("GET", "/api/tts/drafts/1-fr.wav")).status).toBe(404);
    expect((await server.call("POST", "/api/tts/design", { description: "" })).status).toBe(400);

    const kept = await server.call("POST", "/api/tts/voices", { name: "Grave", draft: draft.draft });
    expect(kept.status).toBe(201);
    const voice = ((await kept.json()) as { voice: { id: string; description: string } }).voice;
    expect(voice.description).toBe("Une voix grave.");
    expect((await server.call("POST", "/api/tts/voices", { name: "Encore", draft: draft.draft })).status).toBe(404);
    expect((await server.call("POST", "/api/tts/synthesize", { text: "Un essai.", language: "fr", draft: "9-fr" })).status).toBe(404);
  });

  test("a kept voice: its sample, speaking with it, the list, forgetting it resets the current voice", async () => {
    server = await startQuietServer();
    server.markTtsReady(["voice_design", "base"]);
    server.db.updateSettings({ voiceMode: "qwen", ttsVoice: "preset:vivian" });
    const draft = ((await (await server.call("POST", "/api/tts/design", { description: "Une voix grave." })).json()) as { draft: string }).draft;
    const voice = ((await (await server.call("POST", "/api/tts/voices", { name: "Grave", draft })).json()) as { voice: { id: string } }).voice;
    const sample = await server.call("GET", `/api/tts/voices/${voice.id}/sample.wav`);
    expect(sample.headers.get("content-type")).toContain("audio/wav");

    server.db.updateSettings({ ttsVoice: `designed:${voice.id}` });
    const spoken = await server.call("POST", "/api/tts/synthesize", { text: "Bonjour.", language: "fr" });
    expect(spoken.status).toBe(200);
    expect(spoken.headers.get("x-thinny-tts-model")).toBe("base");
    expect(server.ttsFake.requests.filter((r) => r.method === "synthesize").at(-1)?.params).toMatchObject({ model: "base" });

    const list = ((await (await server.call("GET", "/api/tts/voices")).json()) as { voices: Array<{ id: string }> }).voices;
    expect(list.map((v) => v.id)).toEqual([voice.id]);
    const forgotten = await server.call("DELETE", `/api/tts/voices/${voice.id}`);
    expect(forgotten.status).toBe(200);
    expect(server.db.getSettings().ttsVoice).toBe("preset:vivian");
    expect((await server.call("DELETE", `/api/tts/voices/${voice.id}`)).status).toBe(404);
    expect((await server.call("GET", "/api/tts/voices/nope/sample.wav")).status).toBe(404);
  });

  test("the installation: started, running, refused twice, cancelled", async () => {
    server = await startQuietServer();
    server.ttsFake.installResult = "never";
    const started = await server.call("POST", "/api/tts/install");
    expect(started.status).toBe(202);
    expect((await server.call("POST", "/api/tts/install")).status).toBe(409);
    expect(((await (await server.call("GET", "/api/tts")).json()) as { status: { installing: boolean } }).status.installing).toBe(true);
    expect((await server.call("DELETE", "/api/tts/install")).status).toBe(200);
    expect(((await (await server.call("GET", "/api/tts")).json()) as { status: { installing: boolean } }).status.installing).toBe(false);
  });

  test("a body that is not JSON is refused", async () => {
    server = await startQuietServer();
    const raw = await fetch(`${server.baseUrl}/api/tts/synthesize`, { method: "POST", headers: server.headers, body: "{not json" });
    expect(raw.status).toBe(400);
    expect(((await raw.json()) as { code: string }).code).toBe("bad_request");
  });

  test("the server stops even when the engine of the voice fails to stop", async () => {
    const made = makeTtsEngine();
    made.engine.stop = async () => {
      throw new Error("boom");
    };
    const db = new ThinnyDatabase(":memory:");
    const orchestrator = new ThinnyOrchestrator({
      db, autoDiscoverOnInit: false, buildStamp: null,
      adapters: {
        claude: new QuietAdapter("claude"), zcode: new QuietAdapter("zcode"),
        hermes: new QuietAdapter("hermes"), acp: new QuietAdapter("acp"),
      },
    });
    try {
      const handle = await createDaemonServer({
        port: 0, writeDaemonJson: false, uiDir: "", orchestrator,
        computerUseSocket: false, connectorsIdleMs: 50, tts: made.engine,
      });
      await expect(handle.stop()).resolves.toBeUndefined();
      expect(db.listSessions()).toEqual([]);
    } finally {
      await orchestrator.shutdown();
      made.cleanup();
    }
  });
});
