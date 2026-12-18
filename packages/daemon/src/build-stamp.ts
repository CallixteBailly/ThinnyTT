import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** What the running app was built from, as scripts/build-stamp.ts wrote it beside the daemon. */
export interface BuildStamp {
  commit: string | null;
  commitAt: string | null;
  builtAt: string | null;
  /** The folder of the sources the build ran in. */
  sourcePath: string | null;
  /** Whether files were modified in that folder when the build ran. */
  dirty: boolean | null;
  version: string | null;
}

function readStampFile(file: string): BuildStamp | null {
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
    return {
      commit: text(raw.commit),
      commitAt: text(raw.commitAt),
      builtAt: text(raw.builtAt),
      sourcePath: text(raw.sourcePath),
      dirty: typeof raw.dirty === "boolean" ? raw.dirty : null,
      version: text(raw.version),
    };
  } catch {
    return null;
  }
}

/** The stamp of the build: where the override of a test names it, else beside the binary. */
export function readBuildStamp(env: Record<string, string | undefined> = process.env, execPath: string = process.execPath): BuildStamp | null {
  const override = env.THINNY_BUILD_STAMP;
  if (override) return readStampFile(override);
  return readStampFile(join(dirname(execPath), "build.json"));
}
