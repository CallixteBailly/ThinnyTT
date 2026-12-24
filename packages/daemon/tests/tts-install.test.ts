import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TTS_MODELS, TTS_TOTAL_BYTES } from "@thinnytt/shared";
import { type CommandRunner, findUv, freeDiskBytes, hfHubDir, installEngine, modelBytesOnDisk, modelPresent } from "../src/tts-install";
import { WORKER_SOURCE_PATH } from "../src/tts-worker-source";
import { makeTtsEngine } from "./support/ttsEngine";

/** Plays the commands on a temporary home: what a step would write is written there. */
class FakeRunner implements CommandRunner {
  commands: string[][] = [];
  fail: { match: string; code: number; stderr: string } | null = null;
  holdOn: string | null = null;
  killed = false;
  private held: (() => void) | null = null;
  constructor(
    private home: string,
    private hub: string,
  ) {}

  kill() {
    this.killed = true;
    this.held?.();
    this.held = null;
  }

  async run(command: string[], _options: { cwd?: string; env?: Record<string, string> }) {
    this.commands.push(command);
    const joined = command.join(" ");
    if (this.fail && joined.includes(this.fail.match)) {
      return { code: this.fail.code, stdout: "", stderr: this.fail.stderr };
    }
    if (this.holdOn && joined.includes(this.holdOn)) {
      await new Promise<void>((resolve) => {
        this.held = resolve;
      });
      return { code: null as unknown as number, stdout: "", stderr: "" };
    }
    const file = (path: string, content: string | Buffer = "") => {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, content);
    };
    if (joined.includes("uv venv")) file(join(this.home, "venv", "bin", "python"));
    if (joined.includes("uv pip install")) {
      file(join(this.home, "venv", "lib", "python3.12", "site-packages", "mlx_audio", "__init__.py"));
      file(join(this.home, "venv", "lib", "python3.12", "site-packages", "mlx_audio-0.6.12.dist-info", "METADATA"));
    }
    if (command.includes("--download")) {
      const key = command[command.indexOf("--download") + 1]!;
      const spec = TTS_MODELS.find((m) => m.key === key)!;
      const snap = join(this.hub, `models--${spec.repo.replace("/", "--")}`, "snapshots", "abc");
      mkdirSync(join(snap, "speech_tokenizer"), { recursive: true });
      writeFileSync(join(snap, "model.safetensors"), Buffer.alloc(16));
      writeFileSync(join(snap, "config.json"), "{}");
      writeFileSync(join(snap, "speech_tokenizer", "model.safetensors"), Buffer.alloc(16));
      const blobs = join(this.hub, `models--${spec.repo.replace("/", "--")}`, "blobs");
      mkdirSync(blobs, { recursive: true });
      writeFileSync(join(blobs, "aaa"), Buffer.alloc(1));
    }
    return { code: 0, stdout: "", stderr: "" };
  }
}

function seedFakeUv(home: string) {
  const bin = join(home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "uv"), "");
}

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "thinny-tts-install-"));
  seedFakeUv(home);
  const hub = join(home, "cache", "hub");
  mkdirSync(hub, { recursive: true });
  const engineHome = join(home, ".thinnytt", "tts-engine");
  mkdirSync(engineHome, { recursive: true });
  const runner = new FakeRunner(engineHome, hub);
  const progress: string[] = [];
  const controller = new AbortController();
  const ctx = (extra: Record<string, unknown> = {}) => ({
    engineHome,
    models: TTS_MODELS,
    hub,
    homeDir: home,
    run: runner,
    readWorkerSource: async () => "# worker\n",
    onProgress: (p: { label: string; fraction: number }) => progress.push(`${p.label}:${p.fraction.toFixed(2)}`),
    cancel: controller.signal,
    kill: () => runner.kill(),
    freeBytes: () => 500e9,
    ...extra,
  });
  return { home, hub, engineHome, runner, progress, controller, ctx, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

describe("the installer of the engine", () => {
  test("the cache of Hugging Face follows its variables", () => {
    expect(hfHubDir({ HF_HUB_CACHE: "/a" }, "/h")).toBe("/a");
    expect(hfHubDir({ HF_HOME: "/b" }, "/h")).toBe(join("/b", "hub"));
    expect(hfHubDir({}, "/h")).toBe(join("/h", ".cache", "huggingface", "hub"));
  });

  test("uv is looked for in PATH and in three folders", () => {
    const known = new Set(["/Users/x/.local/bin/uv"]);
    expect(findUv({ PATH: "/usr/bin:/bin" }, "/Users/x", (p) => known.has(p))).toBe("/Users/x/.local/bin/uv");
    expect(findUv({ PATH: "/opt/tools:/bin" }, "/Users/x", (p) => p === "/opt/tools/uv")).toBe("/opt/tools/uv");
    expect(findUv({ PATH: "/bin" }, "/Users/x", () => false)).toBeNull();
  });

  test("a model is on the disk when its snapshot holds its three files", () => {
    const f = fixture();
    const repo = TTS_MODELS[0]!.repo;
    try {
      expect(modelPresent(repo, f.hub)).toBe(false);
      expect(modelBytesOnDisk(repo, f.hub)).toBe(0);
      const snap = join(f.hub, `models--${repo.replace("/", "--")}`, "snapshots", "abc");
      mkdirSync(join(snap, "speech_tokenizer"), { recursive: true });
      writeFileSync(join(snap, "model.safetensors"), Buffer.alloc(1000));
      writeFileSync(join(snap, "config.json"), "{}");
      expect(modelPresent(repo, f.hub)).toBe(false); // the speech tokenizer lacks
      writeFileSync(join(snap, "speech_tokenizer", "model.safetensors"), Buffer.alloc(500));
      expect(modelPresent(repo, f.hub)).toBe(true);
      expect(modelBytesOnDisk(repo, f.hub)).toBeGreaterThanOrEqual(1500);
    } finally {
      f.cleanup();
    }
  });

  test("a model is counted once in the cache with a shared store, and a download in progress is counted", () => {
    const f = fixture();
    const repo = TTS_MODELS[0]!.repo;
    try {
      const modelDir = join(f.hub, `models--${repo.replace("/", "--")}`);
      const store = join(f.hub, "blobs", "0a", "hash1");
      mkdirSync(join(store, ".."), { recursive: true });
      writeFileSync(store, Buffer.alloc(1000));
      const repoBlobs = join(modelDir, "blobs");
      mkdirSync(repoBlobs, { recursive: true });
      symlinkSync("../../blobs/0a/hash1", join(repoBlobs, "etag1"));
      const snap = join(modelDir, "snapshots", "abc");
      mkdirSync(join(snap, "speech_tokenizer"), { recursive: true });
      symlinkSync("../../blobs/etag1", join(snap, "model.safetensors"));
      writeFileSync(join(snap, "config.json"), Buffer.alloc(60));
      writeFileSync(join(snap, "speech_tokenizer", "model.safetensors"), Buffer.alloc(40));
      expect(modelPresent(repo, f.hub)).toBe(true);
      expect(modelBytesOnDisk(repo, f.hub)).toBe(1100);
      writeFileSync(join(repoBlobs, "etag1.incomplete"), Buffer.alloc(300));
      expect(modelBytesOnDisk(repo, f.hub)).toBe(1400);
    } finally {
      f.cleanup();
    }
  });

  test("the free bytes are a number", () => {
    expect(freeDiskBytes(tmpdir())).toBeGreaterThan(0);
  });

  test("it installs everything in order, writes the worker, then nothing more the second time", async () => {
    const f = fixture();
    try {
      expect(TTS_TOTAL_BYTES).toBeGreaterThan(9e9);
      await installEngine(f.ctx());
      expect(f.runner.commands.filter((c) => c.join(" ").includes("uv venv"))).toHaveLength(1);
      expect(f.runner.commands.filter((c) => c.join(" ").includes("uv pip install"))).toHaveLength(1);
      expect(f.runner.commands.filter((c) => c.includes("--download"))).toHaveLength(3);
      expect(f.progress[0]).toMatch(/^environment:/);
      expect(f.progress[f.progress.length - 1]).toBe("download:1.00");
      expect(readFileSync(join(f.engineHome, "qwen_worker.py"), "utf8")).toBe("# worker\n");
      expect(modelPresent(TTS_MODELS[2]!.repo, f.hub)).toBe(true);
      const before = f.runner.commands.length;
      await installEngine(f.ctx());
      expect(f.runner.commands.slice(before)).toHaveLength(0);
    } finally {
      f.cleanup();
    }
  });

  test("a step that fails names its code and keeps what was done before", async () => {
    const f = fixture();
    try {
      f.runner.fail = { match: "uv pip install", code: 1, stderr: "no network" };
      await expect(installEngine(f.ctx())).rejects.toMatchObject({ code: "package_failed", message: expect.stringContaining("no network") });
      f.runner.fail = null;
      await installEngine(f.ctx());
      expect(f.runner.commands.filter((c) => c.join(" ").includes("uv venv"))).toHaveLength(1);
      expect(modelPresent(TTS_MODELS[0]!.repo, f.hub)).toBe(true);
    } finally {
      f.cleanup();
    }
  });

  test("the installation is cancelled while a model downloads", async () => {
    const f = fixture();
    try {
      f.runner.holdOn = "--download";
      const run = installEngine(f.ctx());
      await new Promise((resolve) => setTimeout(resolve, 30));
      f.controller.abort();
      await expect(run).rejects.toMatchObject({ code: "install_cancelled" });
      expect(f.runner.killed).toBe(true);
    } finally {
      f.cleanup();
    }
  });

  test("the engine installs through its own wiring", async () => {
    let fake: FakeRunner;
    const made = makeTtsEngine({
      run: {
        run: (command: string[], options: { cwd?: string; env?: Record<string, string> }) => fake.run(command, options),
      },
      freeBytes: () => 500e9,
    });
    // The fake plays the commands on the engine's own home and hub: the files it writes are the
    // ones the presence checks of the engine read.
    fake = new FakeRunner(made.engine.home, join(made.dir, "hub"));
    try {
      seedFakeUv(made.dir);
      await made.engine.install();
      const status = made.engine.status();
      expect(status.state).toBe("ready");
      expect(status.environment).toBe(true);
      expect(status.models.custom_voice.present).toBe(true);
      expect(status.models.voice_design.present).toBe(true);
      expect(status.models.base.present).toBe(true);
      expect(readFileSync(join(made.engine.home, "qwen_worker.py"), "utf8")).toBe(await Bun.file(WORKER_SOURCE_PATH).text());
      const before = fake.commands.length;
      await made.engine.install();
      expect(fake.commands.slice(before)).toHaveLength(0);
    } finally {
      await made.engine.stop();
      made.cleanup();
    }
  }, 10_000);
});
