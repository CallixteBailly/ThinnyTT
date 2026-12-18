import { existsSync, readdirSync, realpathSync, statfsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { TTS_MLX_AUDIO_VERSION, TTS_TOTAL_BYTES, gigabytes, type TtsModelSpec, type TtsProgress } from "@thinnytt/shared";
import { TtsError } from "./tts";
import { ensureWorkerFile } from "./tts-worker-source";

export interface CommandRunner {
  run(command: string[], options: { cwd?: string; env?: Record<string, string> }): Promise<{ code: number; stdout: string; stderr: string }>;
}

/** Where uv is looked for beyond the PATH: the folder of its installer, then the two of Homebrew. */
const UV_EXTRA_FOLDERS = ["/opt/homebrew/bin", "/usr/local/bin"];

/** The margin kept free on the disk on top of the bytes of the models. */
const DISK_MARGIN_BYTES = 1_000_000_000;
/** The environment takes a tenth of the progress, the three downloads the rest. */
const ENVIRONMENT_SHARE = 0.1;
/** The bytes of a model on the disk are read again at this pace while it downloads. */
const DOWNLOAD_POLL_MS = 500;

/** The folder of the cache of Hugging Face: HF_HUB_CACHE, else HF_HOME/hub, else ~/.cache/huggingface/hub. */
export function hfHubDir(env: Record<string, string | undefined> = process.env, homeDir: string = homedir()): string {
  const hub = env.HF_HUB_CACHE?.trim();
  if (hub) return hub;
  const home = env.HF_HOME?.trim();
  if (home) return join(home, "hub");
  return join(homeDir, ".cache", "huggingface", "hub");
}

/** The folder of a repo in the hub: models--<org>--<name>. */
function hubModelDir(repo: string, hub: string): string {
  return join(hub, `models--${repo.replaceAll("/", "--")}`);
}

/** The bytes a model takes on the disk (blobs included while it downloads), 0 when absent. */
export function modelBytesOnDisk(repo: string, hub: string): number {
  return countedSize(hubModelDir(repo, hub), new Set());
}

/** True when a snapshot of the repo holds model.safetensors, config.json and speech_tokenizer/model.safetensors. */
export function modelPresent(repo: string, hub: string): boolean {
  const snapshots = join(hubModelDir(repo, hub), "snapshots");
  if (!existsSync(snapshots)) return false;
  let entries: string[];
  try {
    entries = readdirSync(snapshots);
  } catch {
    return false;
  }
  for (const entry of entries) {
    const snapshot = join(snapshots, entry);
    if (
      existsSync(join(snapshot, "model.safetensors")) &&
      existsSync(join(snapshot, "config.json")) &&
      existsSync(join(snapshot, "speech_tokenizer", "model.safetensors"))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The size of a folder counting every real file once: a plain file or a symlink is followed to its
 * real path (realpathSync follows the whole chain), a file already counted through another link is
 * skipped, a dangling link counts for nothing and never throws. An `.incomplete` file is a real
 * file of its own and is counted, so the progress moves while a download goes.
 */
function countedSize(path: string, seen: Set<string>): number {
  let entries: Array<{ name: string; isDirectory(): boolean }>;
  try {
    entries = readdirSync(path, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const child = join(path, entry.name);
    let real: string;
    try {
      real = realpathSync(child);
    } catch {
      continue; // a dangling link counts for nothing
    }
    if (seen.has(real)) continue;
    seen.add(real);
    try {
      const info = statSync(real);
      if (info.isDirectory()) total += countedSize(real, seen);
      else total += info.size;
    } catch {
      // gone between the realpath and the stat, counts for nothing
    }
  }
  return total;
}

/** The free bytes of the disk that holds the folder, null when the system refuses to say. */
export function freeDiskBytes(folder: string): number | null {
  try {
    const stats = statfsSync(folder);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}

/** Where uv is: the PATH first, then ~/.local/bin and the two folders of Homebrew. Null when nowhere. */
export function findUv(env: Record<string, string | undefined>, homeDir: string, exists: (path: string) => boolean = existsSync): string | null {
  const folders = (env.PATH ?? "").split(":").filter((entry) => entry.length > 0);
  folders.push(join(homeDir, ".local", "bin"), ...UV_EXTRA_FOLDERS);
  for (const folder of folders) {
    const candidate = join(folder, "uv");
    if (exists(candidate)) return candidate;
  }
  return null;
}

/** True when the venv holds a python and an installed mlx_audio. */
export function environmentReady(engineHome: string): boolean {
  if (!existsSync(join(engineHome, "venv", "bin", "python"))) return false;
  const lib = join(engineHome, "venv", "lib");
  if (!existsSync(lib)) return false;
  let entries: string[];
  try {
    entries = readdirSync(lib);
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (!entry.startsWith("python3")) continue;
    if (existsSync(join(lib, entry, "site-packages", "mlx_audio"))) return true;
  }
  return false;
}

/** The version of mlx_audio read in the name of its dist-info folder, null when it is not installed. */
export function environmentVersion(engineHome: string): string | null {
  const lib = join(engineHome, "venv", "lib");
  let entries: string[];
  try {
    entries = readdirSync(lib);
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.startsWith("python3")) continue;
    let installed: string[];
    try {
      installed = readdirSync(join(lib, entry, "site-packages"));
    } catch {
      continue;
    }
    for (const name of installed) {
      const match = /^mlx_audio-(.+)\.dist-info$/.exec(name);
      if (match) return match[1]!;
    }
  }
  return null;
}

export interface InstallContext {
  engineHome: string;
  models: readonly TtsModelSpec[];
  hub: string;
  homeDir: string;
  run: CommandRunner;
  readWorkerSource: () => Promise<string>;
  onProgress: (progress: TtsProgress) => void;
  cancel: AbortSignal;
  /** Stops the command the installer is running, called when cancel fires. */
  kill: () => void;
  /** The free bytes of the disk of homeDir; the real freeDiskBytes by default. */
  freeBytes?: () => number | null;
}

function cancelled(): TtsError {
  return new TtsError("install_cancelled", "The installation was cancelled.", 409);
}

/** The last non empty line of a stream, for the message of an error. */
function lastLine(text: string): string {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  return lines[lines.length - 1] ?? "";
}

/** The reason a download gave: the error event of the worker on its stdout, else the last stderr line. */
function downloadReason(result: { code: number; stdout: string; stderr: string }): string {
  for (const line of result.stdout.split("\n").reverse()) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed) as { event?: string; message?: string };
      if (parsed.event === "error" && typeof parsed.message === "string" && parsed.message) return parsed.message;
    } catch {
      // a line that is not JSON tells nothing
    }
  }
  return lastLine(result.stderr) || `exit code ${result.code}`;
}

/**
 * Installs the engine: the venv of Python 3.12, mlx-audio, the worker and the three models. Each
 * step is skipped when its work is already done, so a call after a failure resumes where it
 * stopped and a call on a full install runs nothing. Throws TtsError with the code of the step
 * that failed. Resolves when the three models are on the disk.
 */
export async function installEngine(ctx: InstallContext): Promise<void> {
  const onAbort = () => ctx.kill();
  ctx.cancel.addEventListener("abort", onAbort);
  try {
    // The installation opens on the environment: one emission at 0 before anything moves.
    ctx.onProgress({ step: "environment", label: "environment", fraction: 0, bytes: 0, totalBytes: TTS_TOTAL_BYTES });

    // 1. uv must exist.
    const uv = findUv(process.env, ctx.homeDir);
    if (!uv) {
      throw new TtsError("uv_missing", "uv is missing: install it from https://astral.sh/uv, then try again", 503);
    }

    // 2. The disk must hold the models still to come, plus a margin.
    const downloaded = ctx.models.reduce((sum, model) => sum + modelBytesOnDisk(model.repo, ctx.hub), 0);
    const needed = TTS_TOTAL_BYTES - downloaded;
    const free = ctx.freeBytes ? ctx.freeBytes() : freeDiskBytes(ctx.homeDir);
    if (free !== null && free < needed + DISK_MARGIN_BYTES) {
      throw new TtsError(
        "disk_full",
        `Not enough space on the disk: ${gigabytes(free)} GB free, ${gigabytes(needed)} GB needed for the models.`,
        503,
      );
    }

    // 3. The venv of Python 3.12, only when it holds no python yet: a venv whose packages failed
    // (no network, say) keeps its venv and the next step repairs the packages in it.
    const python = join(ctx.engineHome, "venv", "bin", "python");
    if (!existsSync(python)) {
      ctx.onProgress({ step: "environment", label: "Python", fraction: 0, bytes: 0, totalBytes: TTS_TOTAL_BYTES });
      const venv = await ctx.run.run([uv, "venv", "--python", "3.12", join(ctx.engineHome, "venv")], {});
      if (ctx.cancel.aborted) throw cancelled();
      if (venv.code !== 0) {
        throw new TtsError(
          "python_unavailable",
          `uv could not create the Python 3.12 environment: ${lastLine(venv.stderr) || `exit code ${venv.code}`}`,
          503,
        );
      }
      ctx.onProgress({ step: "environment", label: "Python", fraction: ENVIRONMENT_SHARE / 2, bytes: 0, totalBytes: TTS_TOTAL_BYTES });
    }

    // 4. mlx-audio at the pinned version, only when another version is installed.
    if (environmentVersion(ctx.engineHome) !== TTS_MLX_AUDIO_VERSION) {
      ctx.onProgress({ step: "environment", label: "mlx-audio", fraction: ENVIRONMENT_SHARE / 2, bytes: 0, totalBytes: TTS_TOTAL_BYTES });
      const packages = await ctx.run.run(
        [uv, "pip", "install", "--python", python, `mlx-audio==${TTS_MLX_AUDIO_VERSION}`],
        { env: { VIRTUAL_ENV: join(ctx.engineHome, "venv") } },
      );
      if (ctx.cancel.aborted) throw cancelled();
      if (packages.code !== 0) {
        throw new TtsError(
          "package_failed",
          `mlx-audio ${TTS_MLX_AUDIO_VERSION} failed to install: ${lastLine(packages.stderr) || `exit code ${packages.code}`}`,
          503,
        );
      }
      ctx.onProgress({ step: "environment", label: "mlx-audio", fraction: ENVIRONMENT_SHARE, bytes: 0, totalBytes: TTS_TOTAL_BYTES });
    }

    // 5. The worker, written when absent or different.
    const source = await ctx.readWorkerSource();
    const workerPath = ensureWorkerFile(ctx.engineHome, source);

    // 6. Each model still absent is downloaded by the worker, its bytes measured while it goes.
    let doneBytes = 0;
    for (const model of ctx.models) {
      const before = doneBytes;
      doneBytes += modelBytesOnDisk(model.repo, ctx.hub);
      if (modelPresent(model.repo, ctx.hub)) continue;
      if (ctx.cancel.aborted) throw cancelled();
      const emitProgress = () => {
        const measured = Math.min(before + modelBytesOnDisk(model.repo, ctx.hub), TTS_TOTAL_BYTES);
        const fraction = Math.min(1, ENVIRONMENT_SHARE + (1 - ENVIRONMENT_SHARE) * (measured / TTS_TOTAL_BYTES));
        ctx.onProgress({ step: "download", label: model.label, fraction, bytes: measured, totalBytes: TTS_TOTAL_BYTES });
      };
      emitProgress();
      const timer = setInterval(emitProgress, DOWNLOAD_POLL_MS);
      timer.unref?.();
      try {
        const result = await ctx.run.run([python, workerPath, "--download", model.key], {});
        if (ctx.cancel.aborted) throw cancelled();
        if (result.code !== 0) {
          throw new TtsError("download_failed", `The download of ${model.label} failed: ${downloadReason(result)}`, 503);
        }
      } finally {
        clearInterval(timer);
      }
    }

    // 7. The models are read again: the download is only over when they are all on the disk.
    doneBytes = 0;
    for (const model of ctx.models) {
      if (!modelPresent(model.repo, ctx.hub)) {
        throw new TtsError("download_failed", `The model ${model.label} is not on the disk after its download.`, 503);
      }
      doneBytes += modelBytesOnDisk(model.repo, ctx.hub);
    }
    ctx.onProgress({
      step: "download",
      label: "download",
      fraction: 1,
      bytes: Math.min(doneBytes, TTS_TOTAL_BYTES),
      totalBytes: TTS_TOTAL_BYTES,
    });
  } finally {
    ctx.cancel.removeEventListener("abort", onAbort);
  }
}
