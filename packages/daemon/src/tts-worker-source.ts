import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import workerSource from "../tts/qwen_worker.py" with { type: "file" };

/** The path of the worker as Bun embedded it: read with `Bun.file`, valid from a compiled binary too. */
export const WORKER_SOURCE_PATH: string = workerSource;

/** The name of the worker on the disk of the engine, next to its venv. */
export const WORKER_FILE = "qwen_worker.py";

/**
 * The worker as a real file under the home of the engine, ready for Python. The source embedded in
 * the binary sits at a path only Bun can read (a `Bun.file` reads it, Python cannot open it), so it
 * is written on the disk first. Nothing is written when the file already holds this source;
 * otherwise it goes through a `.tmp` and a rename, so a daemon killed in the middle leaves the
 * previous worker whole. Returns the path Python is started from.
 */
export function ensureWorkerFile(engineHome: string, source: string): string {
  const workerPath = join(engineHome, WORKER_FILE);
  let current = "";
  try {
    current = readFileSync(workerPath, "utf8");
  } catch {
    // absent yet
  }
  if (current === source) return workerPath;
  mkdirSync(engineHome, { recursive: true });
  const tmpPath = join(engineHome, `${WORKER_FILE}.tmp`);
  writeFileSync(tmpPath, source);
  renameSync(tmpPath, workerPath);
  return workerPath;
}
