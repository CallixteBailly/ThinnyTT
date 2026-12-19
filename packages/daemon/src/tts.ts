import {
  DEFAULT_TTS_VOICE,
  TTS_LANGUAGE_NAMES,
  TTS_MODELS,
  TTS_MLX_AUDIO_VERSION,
  TTS_REFERENCE_TEXT,
  TTS_TOTAL_BYTES,
  isTtsDraftName,
  isQwenSpeaker,
  parseTtsVoice,
  ttsModelForVoice,
  type ResolvedLanguage,
  type TtsDesignedVoice,
  type TtsDraftMeta,
  type TtsEngineState,
  type TtsModelInfo,
  type TtsModelKey,
  type TtsProgress,
  type TtsStatus,
  type TtsWorkerState,
} from "@thinnytt/shared";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, sep } from "node:path";
import { environmentReady, freeDiskBytes, hfHubDir, installEngine, modelBytesOnDisk, modelPresent } from "./tts-install";
import { ensureWorkerFile, WORKER_SOURCE_PATH } from "./tts-worker-source";

/** Requests in flight beyond the one being answered, before a caller is told engine_busy. */
const TTS_MAX_QUEUE = 8;
/** The disk is read again at most every 5 s during the checks of a synthesis. */
const TTS_DISK_CHECK_MS = 5_000;
const TTS_HELLO_TIMEOUT_MS = 60_000;
const TTS_REQUEST_TIMEOUT_MS = 120_000;
const TTS_IDLE_UNLOAD_MS = 30 * 60_000;
/** Three workers that died within five minutes put the engine in error. */
const TTS_CRASH_WINDOW_MS = 5 * 60_000;
const TTS_CRASH_LIMIT = 3;

export type TtsErrorCode =
  | "engine_missing" | "model_missing" | "worker_failed" | "worker_crashed" | "timeout" | "engine_busy"
  | "bad_request" | "not_found" | "draft_missing" | "install_running" | "uv_missing" | "disk_full"
  | "python_unavailable" | "package_failed" | "download_failed" | "install_cancelled" | "internal";

const TTS_ERROR_CODES: readonly string[] = [
  "engine_missing", "model_missing", "worker_failed", "worker_crashed", "timeout", "engine_busy",
  "bad_request", "not_found", "draft_missing", "install_running", "uv_missing", "disk_full",
  "python_unavailable", "package_failed", "download_failed", "install_cancelled", "internal",
];

export class TtsError extends Error {
  constructor(public readonly code: TtsErrorCode, message: string, public readonly status: number) {
    super(message);
    this.name = "TtsError";
  }
}

export interface WorkerHandle {
  send(line: string): void;
  onLine(handler: (line: string) => void): void;
  onExit(handler: (code: number | null) => void): void;
  kill(): void;
}

/** Starts the worker. The tests give a fake. */
export type WorkerSpawner = (python: string, script: string, outDir: string) => WorkerHandle;

export interface CommandRunner {
  run(command: string[], options: { cwd?: string; env?: Record<string, string> }): Promise<{ code: number; stdout: string; stderr: string }>;
}

export interface TtsSettingsLike {
  voiceMode: string;
  ttsVoice: string;
  ttsInstruct: string;
}

export interface TtsVoiceStoreLike {
  readonly dir: string;
  list(): TtsDesignedVoice[];
  samplePath(id: string): string | null;
  draftWavPath(draft: string): string | null;
  draftMeta(draft: string): TtsDraftMeta | null;
  writeDraft(input: { seed: number; language: ResolvedLanguage; audio: Uint8Array; description: string; createdAt: string }): string;
  /** Deletes the drafts made before `now` (all of them when now is not given); returns how many. */
  cleanDrafts(now?: number): number;
}

export type SynthesisRequest =
  | { kind: "preset"; speaker: string; instruct: string | null; text: string; language: ResolvedLanguage; seed?: number }
  | { kind: "designed"; reference: string; referenceText: string; text: string; language: ResolvedLanguage; seed?: number }
  | { kind: "design"; description: string; text: string; language: ResolvedLanguage; seed: number };

export interface SynthesisResult {
  audio: Uint8Array;
  durationMs: number;
  elapsedMs: number;
  sampleRate: number;
  model: TtsModelKey;
}

export interface TtsEngineOptions {
  homeDir: string;
  voices: TtsVoiceStoreLike;
  settings: () => TtsSettingsLike;
  onStatus?: (status: TtsStatus) => void;
  spawn?: WorkerSpawner;
  run?: CommandRunner;
  /** The free bytes of the disk for the check of the installer; the real free bytes by default. */
  freeBytes?: () => number | null;
  now?: () => number;
  idleUnloadMs?: number;
  /** For a load and a synthesis (120 s by default). */
  requestTimeoutMs?: number;
  randomSeed?: () => number;
}

/** A line of the worker: an answer (with an id) or a notice. */
interface WorkerLine {
  id?: unknown;
  ok?: unknown;
  result?: Record<string, unknown>;
  error?: { code?: unknown; message?: unknown };
  event?: unknown;
  level?: unknown;
  message?: unknown;
}

/** A request of a caller, between its acceptance and its answer. */
interface PendingRequest {
  method: string;
  params: Record<string, unknown>;
  timeoutMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  resolve(result: Record<string, unknown>): void;
  reject(error: TtsError): void;
}

/** The hello of a worker that just started, before the first request of a caller goes through. */
interface HelloWaiter {
  id: string;
  timer: ReturnType<typeof setTimeout> | null;
}

/** The HTTP status that goes with an engine error code. */
function statusForCode(code: TtsErrorCode): number {
  switch (code) {
    case "bad_request": return 400;
    case "not_found":
    case "draft_missing": return 404;
    case "engine_busy": return 429;
    case "timeout": return 504;
    case "internal": return 500;
    default: return 503;
  }
}

function asTtsErrorCode(value: unknown): TtsErrorCode {
  return typeof value === "string" && TTS_ERROR_CODES.includes(value) ? (value as TtsErrorCode) : "internal";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** The seeds of the drafts: 1 to 2^31 - 1, what the worker accepts. */
function defaultSeed(): number {
  return 1 + Math.floor(Math.random() * 2_147_483_646);
}

/**
 * The default spawner: the real worker as a child process. Its stdout carries the protocol alone
 * (one JSON object per line); its stderr goes to the log of the daemon and never to a protocol
 * stream.
 */
function spawnRealWorker(python: string, script: string, outDir: string): WorkerHandle {
  const child = Bun.spawn([python, script, "--out", outDir, "--max-resident", "2"], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const lineHandlers: Array<(line: string) => void> = [];
  const exitHandlers: Array<(code: number | null) => void> = [];
  let buffer = "";
  void (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of child.stdout as ReadableStream<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let index = buffer.indexOf("\n");
        while (index >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line) for (const handler of lineHandlers) handler(line);
          index = buffer.indexOf("\n");
        }
      }
    } catch {
      // the worker died: the exit handler tells the engine
    }
  })();
  void (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of child.stderr as ReadableStream<Uint8Array>) {
        for (const line of decoder.decode(chunk, { stream: true }).split("\n")) {
          const text = line.trim();
          if (text) console.error(`[tts-worker] ${text}`);
        }
      }
    } catch {
      // nothing to read anymore
    }
  })();
  void child.exited.then((code) => {
    for (const handler of exitHandlers) handler(code ?? null);
  });
  return {
    send(line: string): void {
      child.stdin.write(`${line}\n`);
      child.stdin.flush();
    },
    onLine(handler: (line: string) => void): void {
      lineHandlers.push(handler);
    },
    onExit(handler: (code: number | null) => void): void {
      exitHandlers.push(handler);
    },
    kill(): void {
      try {
        child.kill();
      } catch {
        // already gone
      }
    },
  };
}

/**
 * The runner the installer uses by default: one child at a time, started with Bun.spawn from the
 * working folder (or options.cwd), stdin ignored, stdout and stderr piped and collected, the
 * entries of options.env added to process.env. kill stops the child that runs.
 */
function makeBunRunner(): CommandRunner & { kill(): void } {
  let current: { kill(): unknown } | null = null;
  return {
    async run(command: string[], options: { cwd?: string; env?: Record<string, string> }) {
      const child = Bun.spawn(command, {
        cwd: options.cwd,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, ...options.env },
      });
      current = child;
      try {
        const stdout = await new Response(child.stdout).text();
        const stderr = await new Response(child.stderr).text();
        const code = await child.exited;
        return { code: typeof code === "number" ? code : 1, stdout, stderr };
      } finally {
        if (current === child) current = null;
      }
    },
    kill(): void {
      const child = current;
      if (!child) return;
      try {
        child.kill();
      } catch {
        // already gone
      }
    },
  };
}

const bunRunner = makeBunRunner();

/**
 * The local engine of Qwen3-TTS. One worker at a time, one request answered at a time, eight more
 * queued; the models leave the memory after an idle time; the state of the disk is read again at
 * most every 5 s.
 */
export class TtsEngine {
  readonly voices: TtsVoiceStoreLike;

  private readonly homeDir: string;
  private readonly settingsOf: () => TtsSettingsLike;
  private readonly onStatus: ((status: TtsStatus) => void) | null;
  private readonly spawnFn: WorkerSpawner;
  /** The runner of the installer; kept here so the option is wired once. */
  private readonly runFn: CommandRunner | null;
  /** The free bytes of the disk the installer checks, null for the real ones. */
  private readonly freeBytesFn: (() => number | null) | null;
  private readonly nowFn: () => number;
  private readonly idleUnloadMs: number;
  private readonly requestTimeoutMs: number;
  private readonly randomSeedFn: () => number;

  // The disk, cached (read again at most every 5 s, or fully by refreshStatus).
  private environmentPresent = false;
  private envCheckedAt = 0;
  private readonly modelPresentCache: Record<TtsModelKey, boolean> = { custom_voice: false, voice_design: false, base: false };
  private readonly modelBytesCache: Record<TtsModelKey, number> = { custom_voice: 0, voice_design: 0, base: 0 };
  private modelCacheAt = 0;
  private diskFreeBytes: number | null = null;

  // The installation.
  private installing = false;
  private installController: AbortController | null = null;
  private progress: TtsProgress | null = null;
  private lastError: { code: string; message: string } | null = null;
  private readonly deaths: number[] = [];

  // The worker and its queue.
  private workerHandle: WorkerHandle | null = null;
  private workerState: TtsWorkerState = "stopped";
  private resident: TtsModelKey[] = [];
  private helloWaiter: HelloWaiter | null = null;
  private handshakeDone = false;
  private pending: PendingRequest | null = null;
  private readonly queue: PendingRequest[] = [];
  private currentId: string | null = null;
  private requestSeq = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** True while a start of the worker is under way: no second start begins before it ends. */
  private workerStarting = false;
  /** The source of the worker, read once from its embedded path and kept for the next starts. */
  private workerSourcePromise: Promise<string> | null = null;
  private lastStatus: TtsStatus;

  constructor(options: TtsEngineOptions) {
    this.homeDir = options.homeDir;
    this.voices = options.voices;
    this.settingsOf = options.settings;
    this.onStatus = options.onStatus ?? null;
    this.spawnFn = options.spawn ?? spawnRealWorker;
    this.runFn = options.run ?? null;
    this.freeBytesFn = options.freeBytes ?? null;
    this.nowFn = options.now ?? Date.now;
    this.idleUnloadMs = options.idleUnloadMs ?? TTS_IDLE_UNLOAD_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? TTS_REQUEST_TIMEOUT_MS;
    this.randomSeedFn = options.randomSeed ?? defaultSeed;
    this.lastStatus = this.refreshStatus();
  }

  /** The folder of the engine: `<homeDir>/.thinnytt/tts-engine`. */
  get home(): string {
    return join(this.homeDir, ".thinnytt", "tts-engine");
  }

  /** Reads the disk again (the environment, the models, the free bytes) and keeps the rest. */
  refreshStatus(): TtsStatus {
    this.environmentPresent = environmentReady(this.home);
    this.envCheckedAt = this.nowFn();
    this.modelBytesCache.custom_voice = 0;
    this.modelBytesCache.voice_design = 0;
    this.modelBytesCache.base = 0;
    const hub = hfHubDir(process.env, this.homeDir);
    for (const spec of TTS_MODELS) this.modelPresentCache[spec.key] = modelPresent(spec.repo, hub);
    this.modelCacheAt = this.nowFn();
    this.diskFreeBytes = freeDiskBytes(this.homeDir);
    return this.emit();
  }

  status(): TtsStatus {
    return this.lastStatus;
  }

  /** Deletes the old drafts of the attempts: the daemon calls it when it starts. */
  cleanDrafts(now?: number): number {
    return this.voices.cleanDrafts(now);
  }

  /**
   * Installs the environment and the three models. One installation at a time; each progress is
   * kept and sent to onStatus; on an error its code and message are kept for the status and the
   * error is rethrown (409 for a cancellation, 503 otherwise).
   */
  async install(): Promise<void> {
    if (this.installing) throw new TtsError("install_running", "An installation is already running.", 409);
    this.installing = true;
    this.lastError = null;
    this.progress = null;
    this.emit();
    const controller = new AbortController();
    this.installController = controller;
    const runner: CommandRunner & { kill?: () => void } = this.runFn ?? bunRunner;
    try {
      await installEngine({
        engineHome: this.home,
        models: TTS_MODELS,
        hub: hfHubDir(process.env, this.homeDir),
        homeDir: this.homeDir,
        run: runner,
        readWorkerSource: () => Bun.file(WORKER_SOURCE_PATH).text(),
        onProgress: (progress) => {
          this.progress = progress;
          this.emit();
        },
        cancel: controller.signal,
        kill: () => runner.kill?.(),
        freeBytes: this.freeBytesFn ?? undefined,
      });
      this.refreshStatus();
      void this.prewarm();
    } catch (err) {
      const code = err instanceof TtsError ? err.code : "internal";
      const message = err instanceof Error ? err.message : String(err);
      this.lastError = { code, message };
      throw new TtsError(code, message, code === "install_cancelled" ? 409 : 503);
    } finally {
      this.installing = false;
      if (this.installController === controller) this.installController = null;
      this.emit();
    }
  }

  /** Aborts the installation in course: the installer stops its command and fails install_cancelled. */
  async cancelInstall(): Promise<void> {
    this.installController?.abort();
  }

  /**
   * The settings of the voice, or the built-in defaults when their read fails: the base of the
   * daemon is closed before the engine stops, and the status is still built on the way out.
   */
  private voiceSettings(): TtsSettingsLike {
    try {
      return this.settingsOf();
    } catch {
      return { voiceMode: "local", ttsVoice: DEFAULT_TTS_VOICE, ttsInstruct: "" };
    }
  }

  /**
   * Loads the model of the current voice when Qwen3-TTS is the engine. Resolves when that load
   * ended or failed (it can take up to the timeout of a request): a caller that must not wait
   * calls it with `void`, as the server does at its start and on a change of the settings.
   * Never throws: an error is kept for the status.
   */
  async prewarm(): Promise<void> {
    try {
      if (this.voiceSettings().voiceMode !== "qwen") {
        if (this.workerHandle) {
          void this.request("unload", {}, this.requestTimeoutMs).then(
            () => undefined,
            () => undefined,
          );
        }
        return;
      }
      this.refreshEnvironmentIfStale();
      this.refreshModelsIfStale();
      if (!this.environmentPresent) return;
      const model = ttsModelForVoice(parseTtsVoice(this.voiceSettings().ttsVoice));
      if (!this.modelPresentCache[model]) return;
      await this.request("load", { model }, this.requestTimeoutMs);
    } catch (err) {
      // An error of the prewarm is kept for the status and never thrown.
      this.lastError = {
        code: err instanceof TtsError ? err.code : "internal",
        message: err instanceof Error ? err.message : String(err),
      };
      this.emit();
    }
  }

  async synthesize(request: SynthesisRequest): Promise<SynthesisResult> {
    const text = request.text.trim();
    if (text.length < 1 || text.length > 1000) {
      throw new TtsError("bad_request", "The text must hold between 1 and 1000 characters.", 400);
    }
    this.assertEnvironment();
    const model = modelForRequest(request);
    this.assertModelPresent(model);
    const params = this.paramsFor(request, text);
    if (!this.resident.includes(model) && !this.loadInFlight(model)) {
      await this.request("load", { model }, this.requestTimeoutMs);
    }
    const result = await this.request("synthesize", params, this.requestTimeoutMs);
    const audio = this.takeAudio(result);
    return {
      audio,
      durationMs: asNumber(result.durationMs),
      elapsedMs: asNumber(result.elapsedMs),
      sampleRate: asNumber(result.sampleRate),
      model,
    };
  }

  async speak(text: string, options: { language: ResolvedLanguage; voice?: string; draft?: string }): Promise<SynthesisResult> {
    if (options.draft !== undefined) {
      const draft = options.draft;
      if (!isTtsDraftName(draft)) throw new TtsError("bad_request", `The draft name "${draft}" is not valid.`, 400);
      const wavPath = this.voices.draftWavPath(draft);
      const meta = this.voices.draftMeta(draft);
      if (!wavPath || !meta) throw new TtsError("draft_missing", `The draft ${draft} is gone.`, 404);
      return this.synthesize({
        kind: "designed",
        reference: wavPath,
        referenceText: TTS_REFERENCE_TEXT[meta.language],
        text,
        language: options.language,
      });
    }
    const ref = parseTtsVoice(options.voice ?? this.voiceSettings().ttsVoice);
    if (ref.kind === "preset") {
      return this.synthesize({
        kind: "preset",
        speaker: ref.speaker,
        instruct: this.voiceSettings().ttsInstruct || null,
        text,
        language: options.language,
      });
    }
    const voice = this.voices.list().find((entry) => entry.id === ref.voiceId);
    if (!voice) throw new TtsError("not_found", `The voice ${ref.voiceId} does not exist.`, 404);
    const sample = this.voices.samplePath(ref.voiceId);
    if (!sample) throw new TtsError("not_found", `The sample of the voice ${ref.voiceId} is gone.`, 404);
    return this.synthesize({
      kind: "designed",
      reference: sample,
      referenceText: TTS_REFERENCE_TEXT[voice.language],
      text,
      language: options.language,
    });
  }

  async design(description: string, language: ResolvedLanguage): Promise<{ draft: string; seed: number; durationMs: number; elapsedMs: number }> {
    const text = description.trim();
    if (text.length < 1 || text.length > 400) {
      throw new TtsError("bad_request", "The description must hold between 1 and 400 characters.", 400);
    }
    this.assertEnvironment();
    this.assertModelPresent("voice_design");
    const seed = this.randomSeedFn();
    const params: Record<string, unknown> = {
      model: "voice_design",
      text: TTS_REFERENCE_TEXT[language],
      language: TTS_LANGUAGE_NAMES[language],
      instruct: text,
      seed,
    };
    if (!this.resident.includes("voice_design") && !this.loadInFlight("voice_design")) {
      await this.request("load", { model: "voice_design" }, this.requestTimeoutMs);
    }
    const result = await this.request("synthesize", params, this.requestTimeoutMs);
    const audio = this.takeAudio(result);
    const draft = this.voices.writeDraft({
      seed,
      language,
      audio,
      description: text,
      createdAt: new Date(this.nowFn()).toISOString(),
    });
    return { draft, seed, durationMs: asNumber(result.durationMs), elapsedMs: asNumber(result.elapsedMs) };
  }

  /** Cancels the install, tells the worker quit, kills it, and fails the requests waiting. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.clearIdleTimer();
    await this.cancelInstall();
    const waiting = this.queue.splice(0, this.queue.length);
    const pending = this.pending;
    this.pending = null;
    const hello = this.helloWaiter;
    this.helloWaiter = null;
    if (hello?.timer) clearTimeout(hello.timer);
    if (this.workerHandle) {
      const handle = this.workerHandle;
      this.workerHandle = null;
      try {
        handle.send(JSON.stringify({ id: this.nextId(), method: "quit", params: {} }));
      } catch {
        // the worker is already gone
      }
      try {
        handle.kill();
      } catch {
        // already gone
      }
    }
    this.workerState = "stopped";
    this.resident = [];
    this.currentId = null;
    const failure = new TtsError("worker_failed", "The engine is stopping.", 503);
    if (pending) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(failure);
    }
    for (const item of waiting) item.reject(failure);
    this.emit();
  }

  // The disk, read lazily.

  private refreshEnvironmentIfStale(): void {
    if (this.envCheckedAt !== 0 && this.nowFn() - this.envCheckedAt < TTS_DISK_CHECK_MS) return;
    this.environmentPresent = environmentReady(this.home);
    this.envCheckedAt = this.nowFn();
  }

  private refreshModelsIfStale(): void {
    if (this.modelCacheAt !== 0 && this.nowFn() - this.modelCacheAt < TTS_DISK_CHECK_MS) return;
    const hub = hfHubDir(process.env, this.homeDir);
    for (const spec of TTS_MODELS) this.modelPresentCache[spec.key] = modelPresent(spec.repo, hub);
    this.modelCacheAt = this.nowFn();
  }

  private assertEnvironment(): void {
    this.refreshEnvironmentIfStale();
    if (!this.environmentPresent) {
      throw new TtsError("engine_missing", "The engine of Qwen3-TTS is not installed.", 503);
    }
  }

  private assertModelPresent(model: TtsModelKey): void {
    this.refreshModelsIfStale();
    if (this.modelPresentCache[model]) return;
    const label = TTS_MODELS.find((spec) => spec.key === model)?.label ?? model;
    throw new TtsError("model_missing", `The model ${label} is not on the disk.`, 503);
  }

  // The requests.

  private paramsFor(request: SynthesisRequest, text: string): Record<string, unknown> {
    const language = TTS_LANGUAGE_NAMES[request.language];
    if (request.kind === "preset") {
      return {
        model: "custom_voice",
        text,
        language,
        speaker: request.speaker,
        instruct: request.instruct || null,
        seed: request.seed ?? this.randomSeedFn(),
      };
    }
    if (request.kind === "designed") {
      return {
        model: "base",
        text,
        language,
        refAudio: request.reference,
        refText: request.referenceText,
        seed: request.seed ?? this.randomSeedFn(),
      };
    }
    return {
      model: "voice_design",
      text: TTS_REFERENCE_TEXT[request.language],
      language,
      instruct: request.description,
      seed: request.seed,
    };
  }

  /** True when a load of this model is already on its way (pending or queued). */
  private loadInFlight(model: TtsModelKey): boolean {
    const items = this.pending ? [this.pending, ...this.queue] : [...this.queue];
    return items.some((item) => item.method === "load" && item.params.model === model);
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    if (this.stopped) return Promise.reject(new TtsError("worker_failed", "The engine is stopping.", 503));
    if (this.queue.length >= TTS_MAX_QUEUE) {
      this.emit();
      return Promise.reject(new TtsError("engine_busy", `The engine already has ${TTS_MAX_QUEUE} requests queued.`, 429));
    }
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const item: PendingRequest = { method, params, timeoutMs, timer: null, resolve, reject };
      if (this.pending) this.queue.push(item);
      else {
        this.pending = item;
        this.advance();
      }
    });
  }

  /**
   * Moves the machinery along: sends the request being answered when the worker greeted, else
   * takes the next queued one (starting the worker when there is none).
   */
  private advance(): void {
    if (this.stopped || this.helloWaiter) return;
    if (!this.pending && this.queue.length > 0) this.pending = this.queue.shift()!;
    if (this.pending && this.workerHandle && this.handshakeDone) {
      this.sendCurrent();
      return;
    }
    if (this.pending && !this.workerHandle) this.ensureWorker();
  }

  private sendCurrent(): void {
    const item = this.pending;
    if (!item || !this.workerHandle) return;
    const id = this.nextId();
    this.currentId = id;
    try {
      this.workerHandle.send(JSON.stringify({ id, method: item.method, params: item.params }));
    } catch (err) {
      this.currentId = null;
      this.pending = null;
      item.reject(new TtsError("worker_failed", `The worker refused the request: ${err instanceof Error ? err.message : String(err)}`, 503));
      this.advance();
      return;
    }
    item.timer = setTimeout(() => {
      if (this.pending !== item) return;
      this.pending = null;
      this.currentId = null;
      if (item.timer) clearTimeout(item.timer);
      this.teardownWorker();
      item.reject(new TtsError("timeout", `The worker did not answer ${item.method} within ${item.timeoutMs} ms.`, 504));
      this.emit();
      this.advance();
    }, item.timeoutMs);
  }

  private nextId(): string {
    this.requestSeq += 1;
    return String(this.requestSeq);
  }

  /**
   * The worker, started on the first request, greeted with hello before anything else. The source
   * embedded in the binary sits at a path only Bun can read (a `Bun.file` reads it, Python cannot
   * open it), so it is written to a real file under the home of the engine first, and Python is
   * started from that file; an update of the app that changes the worker rewrites the file, since
   * its content then differs. The start stays synchronous for its callers: the source is read once
   * and kept, and while a start is under way no second one begins.
   */
  private ensureWorker(): void {
    if (this.workerHandle || this.workerStarting) return;
    const outDir = join(this.voices.dir, "tmp");
    try {
      mkdirSync(outDir, { recursive: true });
    } catch {
      // exists already
    }
    this.workerStarting = true;
    void this.workerSource()
      .then((source) => ensureWorkerFile(this.home, source))
      .then((workerPath) => {
        // The engine stopped while the source was read: no worker starts now, its requests are
        // already failed by the stop itself.
        if (this.stopped || this.workerHandle) return;
        this.startWorker(workerPath, outDir);
      })
      .catch((err) => {
        // A read or a write of the worker that fails must not leak a raw Error into the caller,
        // nor escape into the reply callback or the timer that led here: the request being
        // answered and the whole queue are failed with worker_failed at once (a start under way
        // may not begin a second one for the next queued request), the state failed ends the
        // start, and the next request to arrive begins a new attempt.
        if (this.stopped) return;
        this.workerState = "failed";
        this.resident = [];
        this.failStart(new TtsError("worker_failed", `The worker could not be started: ${err instanceof Error ? err.message : String(err)}`, 503));
      })
      .finally(() => {
        this.workerStarting = false;
        // A request that arrived during the failed start waits no more: a new attempt begins.
        this.advance();
      });
  }

  /** The source of the worker, read once from its embedded path and kept for the next starts. */
  private workerSource(): Promise<string> {
    if (!this.workerSourcePromise) {
      this.workerSourcePromise = Bun.file(WORKER_SOURCE_PATH).text();
    }
    return this.workerSourcePromise;
  }

  /** The spawn of Python and its hello, once the real file of the worker exists. */
  private startWorker(workerPath: string, outDir: string): void {
    const python = join(this.home, "venv", "bin", "python");
    let handle: WorkerHandle;
    try {
      handle = this.spawnFn(python, workerPath, outDir);
    } catch (err) {
      // A spawner that throws (a venv broken by a half-finished install, for instance) must not
      // leak a raw Error into the caller, nor escape into the reply callback or the timer that
      // led here: the request being answered and the whole queue are failed with worker_failed at
      // once, the state failed ends the start, and the next request to arrive begins a new attempt.
      this.workerState = "failed";
      this.resident = [];
      this.failStart(new TtsError("worker_failed", `The worker could not be started: ${err instanceof Error ? err.message : String(err)}`, 503));
      return;
    }
    this.workerHandle = handle;
    this.workerState = "starting";
    this.handshakeDone = false;
    handle.onLine((line) => this.onWorkerLine(line));
    handle.onExit((code) => this.onWorkerExit(code));
    const waiter: HelloWaiter = { id: this.nextId(), timer: null };
    this.helloWaiter = waiter;
    waiter.timer = setTimeout(() => {
      if (this.helloWaiter !== waiter) return;
      this.helloWaiter = null;
      this.teardownWorker();
      this.failStart(new TtsError("timeout", "The worker did not answer hello in time.", 504));
    }, Math.min(TTS_HELLO_TIMEOUT_MS, this.requestTimeoutMs));
    try {
      handle.send(JSON.stringify({ id: waiter.id, method: "hello", params: {} }));
    } catch (err) {
      this.helloWaiter = null;
      if (waiter.timer) clearTimeout(waiter.timer);
      this.teardownWorker();
      this.failStart(new TtsError("worker_failed", `The worker could not be started: ${err instanceof Error ? err.message : String(err)}`, 503));
    }
  }

  /** Kills the worker and forgets it: the next request starts another one. */
  private teardownWorker(): void {
    if (this.workerHandle) {
      const handle = this.workerHandle;
      this.workerHandle = null;
      try {
        handle.kill();
      } catch {
        // already gone
      }
    }
    this.workerState = "failed";
    this.resident = [];
    this.currentId = null;
  }

  /**
   * The end of a start of the worker that failed: the request being answered and the whole queue
   * are failed with the same error, at once, and nothing calls `advance` here, for a start under
   * way may not begin a second one. The next request to arrive starts a new attempt.
   */
  private failStart(error: TtsError): void {
    const items: PendingRequest[] = [];
    if (this.pending) {
      items.push(this.pending);
      this.pending = null;
    }
    items.push(...this.queue.splice(0, this.queue.length));
    this.currentId = null;
    for (const item of items) {
      if (item.timer) clearTimeout(item.timer);
      item.reject(error);
    }
    this.emit();
  }

  private onWorkerLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: WorkerLine;
    try {
      message = JSON.parse(trimmed) as WorkerLine;
    } catch {
      this.note(`a line that is not JSON came from the worker: ${trimmed.slice(0, 120)}`);
      return;
    }
    if (message.event === "log") {
      const level = typeof message.level === "string" ? message.level : "info";
      const text = typeof message.message === "string" ? message.message : "";
      // A healthy run of the worker speaks in info alone (a model loaded, a model left memory):
      // those are dropped. A warn or an error of the worker goes to the error output, one line.
      if (level === "warn" || level === "error") this.note(text ? `${level}: ${text}` : level);
      return;
    }
    if (typeof message.id !== "string") return;
    if (this.helloWaiter && message.id === this.helloWaiter.id) {
      this.settleHello(message);
      return;
    }
    if (this.pending && message.id === this.currentId) {
      this.settlePending(message);
    }
  }

  private settleHello(message: WorkerLine): void {
    const waiter = this.helloWaiter;
    this.helloWaiter = null;
    this.currentId = null;
    if (waiter?.timer) clearTimeout(waiter.timer);
    if (this.stopped) return;
    if (!message.ok) {
      const code = asTtsErrorCode(message.error?.code);
      const text = typeof message.error?.message === "string" ? message.error.message : "the worker refused hello";
      this.teardownWorker();
      this.failStart(new TtsError(code, text, statusForCode(code)));
      return;
    }
    const result = message.result ?? {};
    this.readResident(result);
    this.handshakeDone = true;
    this.workerState = "ready";
    // The version of mlx_audio is only a note: an older one is logged, never refused.
    if (result.mlxAudio !== TTS_MLX_AUDIO_VERSION) {
      this.note(`the worker runs mlx_audio ${String(result.mlxAudio)} instead of ${TTS_MLX_AUDIO_VERSION}`);
    }
    this.scheduleIdleUnload();
    this.advance();
    this.emit();
  }

  private settlePending(message: WorkerLine): void {
    const item = this.pending;
    if (!item) return;
    this.pending = null;
    this.currentId = null;
    if (item.timer) clearTimeout(item.timer);
    if (this.stopped) return;
    if (message.ok) {
      const result = message.result ?? {};
      this.readResident(result);
      // A request that succeeded says the engine works, whatever set the error before (a crash
      // storm, an installation that failed once): the stale error goes, and the state comes back
      // to what the engine truly is.
      this.lastError = null;
      item.resolve(result);
    } else {
      const code = asTtsErrorCode(message.error?.code);
      const text = typeof message.error?.message === "string" && message.error.message
        ? message.error.message
        : `the worker refused ${item.method}`;
      item.reject(new TtsError(code, text, statusForCode(code)));
    }
    this.scheduleIdleUnload();
    this.advance();
    this.emit();
  }

  private onWorkerExit(code: number | null): void {
    const hello = this.helloWaiter;
    this.helloWaiter = null;
    if (hello?.timer) clearTimeout(hello.timer);
    const item = this.pending;
    this.pending = null;
    this.currentId = null;
    if (item) {
      if (item.timer) clearTimeout(item.timer);
      item.reject(new TtsError("worker_failed", `The worker exited (code ${code ?? "unknown"}) while answering ${item.method}.`, 503));
    }
    if (this.workerHandle) this.workerHandle = null;
    if (this.stopped) {
      this.workerState = "stopped";
      return;
    }
    this.workerState = "failed";
    this.resident = [];
    this.handshakeDone = false;
    this.noteDeath();
    this.emit();
    this.advance();
  }

  private noteDeath(): void {
    const now = this.nowFn();
    while (this.deaths.length > 0 && now - this.deaths[0]! >= TTS_CRASH_WINDOW_MS) this.deaths.shift();
    this.deaths.push(now);
    if (this.deaths.length >= TTS_CRASH_LIMIT) {
      this.lastError = { code: "worker_crashed", message: "Three workers died within five minutes." };
    }
  }

  /** A fact about the worker worth the standard error of the daemon: one line, nothing kept. */
  private note(message: string): void {
    console.error(`[tts worker] ${message}`);
  }

  private readResident(result: Record<string, unknown>): void {
    const value = result.resident;
    if (!Array.isArray(value)) return;
    this.resident = value.filter((entry): entry is TtsModelKey => entry === "custom_voice" || entry === "voice_design" || entry === "base");
  }

  /** After each answer a timer of idleUnloadMs sends unload without a model. The worker stays. */
  private scheduleIdleUnload(): void {
    this.clearIdleTimer();
    if (this.stopped || !this.workerHandle) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.stopped || !this.workerHandle) return;
      void this.request("unload", {}, this.requestTimeoutMs).then(
        () => undefined,
        () => undefined,
      );
    }, this.idleUnloadMs);
    this.idleTimer.unref();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  /** Reads the WAV the worker wrote under its out folder, then deletes it. */
  private takeAudio(result: Record<string, unknown>): Uint8Array {
    const path = typeof result.path === "string" ? result.path : "";
    const prefix = join(this.voices.dir, "tmp") + sep;
    if (!path.startsWith(prefix)) {
      throw new TtsError("internal", "The worker answered with a path outside of its folder.", 500);
    }
    let audio: Uint8Array;
    try {
      audio = new Uint8Array(readFileSync(path));
    } catch {
      throw new TtsError("worker_failed", "The audio the worker wrote is gone.", 503);
    }
    rmSync(path, { force: true });
    return audio;
  }

  // The status.

  private emit(): TtsStatus {
    this.lastStatus = this.buildStatus();
    if (this.onStatus) this.onStatus(this.lastStatus);
    return this.lastStatus;
  }

  private buildStatus(): TtsStatus {
    const hub = hfHubDir(process.env, this.homeDir);
    const models = {} as Record<TtsModelKey, TtsModelInfo>;
    let downloadedBytes = 0;
    for (const spec of TTS_MODELS) {
      const present = this.modelPresentCache[spec.key];
      let bytes = 0;
      if (present) {
        bytes = this.modelBytesCache[spec.key];
        if (bytes === 0) {
          bytes = modelBytesOnDisk(spec.repo, hub);
          this.modelBytesCache[spec.key] = bytes;
        }
      }
      models[spec.key] = { present, bytes };
      downloadedBytes += bytes;
    }
    const voiceModel = ttsModelForVoice(parseTtsVoice(this.voiceSettings().ttsVoice));
    const voiceAvailable = this.environmentPresent && this.modelPresentCache[voiceModel];
    const state: TtsEngineState = this.installing
      ? "installing"
      : this.lastError
        ? "error"
        : voiceAvailable
          ? "ready"
          : "missing";
    return {
      state,
      installing: this.installing,
      progress: this.progress,
      error: this.lastError,
      models,
      totalBytes: TTS_TOTAL_BYTES,
      downloadedBytes,
      environment: this.environmentPresent,
      worker: this.workerState,
      resident: [...this.resident],
      queued: this.queue.length + (this.pending ? 1 : 0),
      voices: this.listedVoices(),
      diskFreeBytes: this.diskFreeBytes,
      voiceAvailable,
    };
  }

  /** The voices of the base, or none when their read fails: the base is closed on the way out. */
  private listedVoices(): TtsDesignedVoice[] {
    try {
      return this.voices.list();
    } catch {
      return [];
    }
  }
}

function modelForRequest(request: SynthesisRequest): TtsModelKey {
  if (request.kind === "preset") return "custom_voice";
  if (request.kind === "designed") return "base";
  return "voice_design";
}

/** The three settings of the voice checked for a patch: null when they pass, else the sentence of the refusal. */
export function validateTtsSettingsPatch(patch: Record<string, unknown>): string | null {
  if ("voiceMode" in patch) {
    const value = patch.voiceMode;
    if (value !== "local" && value !== "qwen" && value !== "cloud") return "voiceMode must be local, qwen or cloud";
  }
  if ("ttsVoice" in patch) {
    const value = patch.ttsVoice;
    if (typeof value !== "string") return "ttsVoice must be a text";
    const text = value.trim();
    const preset = /^preset:([a-z_]+)$/.exec(text);
    if (preset) {
      if (!isQwenSpeaker(preset[1]!)) return `Unknown voice: ${value}`;
    } else if (!isQwenSpeaker(text)) {
      const designed = /^designed:(.+)$/.exec(text);
      if (!designed || !/^[A-Za-z0-9-]{1,64}$/.test(designed[1]!)) return `Unknown voice: ${value}`;
    }
  }
  if ("ttsInstruct" in patch) {
    const value = patch.ttsInstruct;
    if (typeof value !== "string") return "ttsInstruct must be a text";
    if (value.length > 200) return "ttsInstruct is longer than 200 characters";
  }
  return null;
}
