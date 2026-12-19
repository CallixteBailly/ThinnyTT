import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { TTS_MODELS, type ResolvedLanguage, type TtsModelKey } from "@thinnytt/shared";
import type { TtsEngineOptions, TtsSettingsLike, WorkerHandle, WorkerSpawner } from "../../src/tts";
import { TtsEngine } from "../../src/tts";
import { ThinnyDatabase } from "../../src/db";
import { TtsVoiceStore } from "../../src/tts-voices";

const MODEL_KEYS: readonly TtsModelKey[] = ["custom_voice", "voice_design", "base"];

/** A WAV of `total` bytes: a real header of 44, then zeros. */
function wavBytes(total: number): Buffer {
  const buffer = Buffer.alloc(total);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(total - 8, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(24000, 24);
  buffer.writeUInt32LE(48000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(total - 44, 40);
  return buffer;
}

/**
 * The worker of the protocol, in memory: it never starts Python. It answers the requests with a
 * delay, writes its WAV under the out folder it was launched with, and can be told to hang, to
 * die, or to wait before answering.
 */
export class FakeWorker implements WorkerHandle {
  /** The models on the disk, as the engine's presence check would find them. */
  public readonly present: Set<TtsModelKey> = new Set();
  public environment = false;
  public resident: TtsModelKey[] = [];
  /** Every request received, in order. */
  public readonly requests: Array<{ id: string; method: string; params: Record<string, unknown> }> = [];
  public delayMs = 0;
  /** The next request is never answered. */
  public hangNext = false;
  /** The next request kills the worker before its answer. */
  public exitOnNext = false;
  /** Whether the engine killed this worker. */
  public killed = false;
  public lastWrittenPath: string | null = null;
  public installResult: "ok" | "never" = "ok";
  public dead = false;

  private readonly lineHandlers: Array<(line: string) => void> = [];
  private readonly exitHandlers: Array<(code: number | null) => void> = [];

  public constructor(private readonly outDir: string) {}

  public send(line: string): void {
    const request = JSON.parse(line) as { id?: string; method: string; params?: Record<string, unknown> };
    this.requests.push({ id: request.id ?? "", method: request.method, params: request.params ?? {} });
    if (request.method === "quit") return;
    if (this.exitOnNext) {
      this.exitOnNext = false;
      setTimeout(() => this.exit(1), 1);
      return;
    }
    const wait = this.delayMs + (this.hangNext ? 1e9 : 0);
    this.hangNext = false;
    setTimeout(() => {
      if (this.dead) return;
      const id = request.id ?? "";
      if (request.method === "hello") return this.reply(id, { python: "3.12.5", mlxAudio: "0.6.12", mlx: "0.32.4", resident: this.resident });
      if (request.method === "status") {
        return this.reply(id, { models: Object.fromEntries(MODEL_KEYS.map((key) => [key, { present: this.present.has(key), path: null }])), resident: this.resident });
      }
      if (request.method === "load") {
        const model = String(request.params!.model) as TtsModelKey;
        if (!this.resident.includes(model)) {
          this.resident.push(model);
          while (this.resident.length > 2) this.resident.shift();
        }
        return this.reply(id, { model, loadMs: 3, resident: this.resident });
      }
      if (request.method === "unload") {
        this.resident = [];
        return this.reply(id, { resident: [] });
      }
      if (request.method === "synthesize") {
        const path = join(this.outDir, `${id || "out"}.wav`);
        writeFileSync(path, wavBytes(2044));
        this.lastWrittenPath = path;
        return this.reply(id, { path, sampleRate: 24000, durationMs: 100, elapsedMs: 5, tokens: 3, resident: this.resident });
      }
      this.reply(id, undefined, "unknown_method");
    }, wait);
  }

  public onLine(handler: (line: string) => void): void {
    this.lineHandlers.push(handler);
  }

  public onExit(handler: (code: number | null) => void): void {
    this.exitHandlers.push(handler);
  }

  public kill(): void {
    this.dead = true;
    this.killed = true;
  }

  public markPresent(key: TtsModelKey): void {
    this.present.add(key);
  }

  /** Writes the answer line to the handlers of onLine, or an error line when a code is given. */
  private reply(id: string, result: unknown, code?: string): void {
    const line = code
      ? JSON.stringify({ id, ok: false, error: { code, message: `the fake refused ${id}` } })
      : JSON.stringify({ id, ok: true, result });
    for (const handler of this.lineHandlers) handler(line);
  }

  private exit(code: number): void {
    this.dead = true;
    for (const handler of this.exitHandlers) handler(code);
  }
}

/** What makeTtsEngine hands to a test: the engine, its fake worker, and the handles around them. */
export interface TtsEngineFixture {
  engine: TtsEngine;
  /** The worker the engine talks to right now. */
  readonly fake: FakeWorker;
  /** The temporary home of the engine (the homeDir of its options). */
  readonly dir: string;
  /** The in-memory database behind the real store of the voices. */
  readonly db: ThinnyDatabase;
  readonly voices: TtsVoiceStore;
  /** The settings object the engine reads live: a test mutates it between two calls. */
  readonly settings: TtsSettingsLike;
  /** Makes the environment and the given models look installed, on the disk and on the fake. */
  markReady(keys: TtsModelKey[]): void;
  /** Writes a created voice with its sample. */
  seedVoice(input: { id: string; language?: ResolvedLanguage; seed?: number }): void;
  /** How many workers the engine started. */
  readonly starts: number;
  /** The script path of every start, in order. */
  readonly scripts: string[];
  /** Whether the last worker was killed by the engine. */
  readonly killed: boolean;
  /** Restores HF_HUB_CACHE and removes the temporary folder. */
  cleanup(): void;
}

/** An engine on a temporary home, with the fake worker instead of Python. */
export function makeTtsEngine(extra: Partial<TtsEngineOptions> = {}, settingsOverride?: TtsSettingsLike): TtsEngineFixture {
  const dir = mkdtempSync(join(tmpdir(), "thinny-tts-engine-"));
  const previousHub = process.env.HF_HUB_CACHE;
  process.env.HF_HUB_CACHE = join(dir, "hub");
  const db = new ThinnyDatabase(":memory:");
  const voices = new TtsVoiceStore(db, join(dir, "tts"));
  const settings: TtsSettingsLike = settingsOverride ?? { voiceMode: "local", ttsVoice: "preset:vivian", ttsInstruct: "" };
  const outDir = join(dir, "tts", "tmp");
  let current: FakeWorker = new FakeWorker(outDir);
  let starts = 0;
  const scripts: string[] = [];
  const spawner: WorkerSpawner = (_python, script, _outDir) => {
    scripts.push(script);
    starts += 1;
    if (!current.dead) return current;
    const next = new FakeWorker(outDir);
    next.environment = current.environment;
    next.exitOnNext = current.exitOnNext;
    for (const key of current.present) next.present.add(key);
    current = next;
    return current;
  };
  const engine = new TtsEngine({
    homeDir: dir,
    voices,
    settings: () => settings,
    spawn: spawner,
    idleUnloadMs: 60_000,
    randomSeed: () => 4242,
    ...extra,
  });
  return {
    engine,
    get fake() {
      return current;
    },
    dir,
    db,
    voices,
    settings,
    markReady(keys: TtsModelKey[]): void {
      current.environment = true;
      for (const key of keys) {
        current.markPresent(key);
        const spec = TTS_MODELS.find((model) => model.key === key);
        if (!spec) continue;
        const snapshot = join(dir, "hub", `models--${spec.repo.replaceAll("/", "--")}`, "snapshots", "abc");
        for (const relative of ["model.safetensors", "config.json", join("speech_tokenizer", "model.safetensors")]) {
          const target = join(snapshot, relative);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, "");
        }
      }
      mkdirSync(join(dir, ".thinnytt", "tts-engine", "venv", "bin"), { recursive: true });
      writeFileSync(join(dir, ".thinnytt", "tts-engine", "venv", "bin", "python"), "");
      mkdirSync(join(dir, ".thinnytt", "tts-engine", "venv", "lib", "python3.12", "site-packages", "mlx_audio"), { recursive: true });
      engine.refreshStatus();
    },
    seedVoice(input: { id: string; language?: ResolvedLanguage; seed?: number }): void {
      db.createTtsVoice({
        id: input.id,
        name: `Voix ${input.id}`,
        description: `Voix de test ${input.id}.`,
        language: input.language ?? "fr",
        seed: input.seed ?? 3,
        createdAt: new Date().toISOString(),
      });
      // The sample sits at the path samplePath answers once it exists: voices/<id>.wav.
      const target = join(voices.dir, "voices", `${input.id}.wav`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, wavBytes(2044));
    },
    get starts(): number {
      return starts;
    },
    get scripts(): string[] {
      return scripts;
    },
    get killed(): boolean {
      return current.killed;
    },
    cleanup(): void {
      db.close();
      if (previousHub === undefined) delete process.env.HF_HUB_CACHE;
      else process.env.HF_HUB_CACHE = previousHub;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
