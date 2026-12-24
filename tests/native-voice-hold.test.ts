import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The tap, the hold, the partials and the clocks of the native shell (D1 to D4). The controller
// is compiled here with the same compiler the app uses, with stand-ins in place of the engine,
// the recognisers and the permissions; the state of the Space key is injected, so no key is
// pressed and no microphone is opened. Without clang (no command line tools) the shell could
// not be built either: the suite says so and moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const DRIVER = "voice-hold";
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

suite("native tap, hold, partials and clocks", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-voice-hold-"));
    const out = join(workDir, DRIVER);
    const build = spawnSync(
      "clang",
      [
        "-fobjc-arc",
        "-Wall",
        "-Wextra",
        "-Wno-unused-parameter",
        "-framework",
        "Foundation",
        "-framework",
        "AVFoundation",
        "-framework",
        "Speech",
        "-framework",
        "Carbon",
        "-I",
        join(SRC, "src"),
        "-o",
        out,
        join(SRC, "src", "VoiceController.m"),
        join(SRC, "src", "ThinnyModels.m"),
        join(SRC, "src", "VoiceLog.m"),
        join(SRC, "src", "WakePhrase.m"),
        join(SRC, "tests", "voice-hold-main.m"),
      ],
      { encoding: "utf8" },
    );
    if (build.status !== 0) {
      throw new Error(`clang failed:\n${build.stderr}`);
    }
    binary = out;
  }, 120_000);

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  test("a tap waits 1.2 s of silence, a hold ends at its release, an unreadable key is a tap, a second tap commits at once, the partials share the request id, and leaving listening stamps the feedback clock", () => {
    if (!binary) throw new Error("driver not compiled");
    // The driver takes no argument. The voice log of the controller follows the home directory:
    // it goes to the work directory, not to the log of the installed app.
    const run = spawnSync(binary, [], {
      encoding: "utf8",
      env: { HOME: workDir, CFFIXED_USER_HOME: workDir },
      timeout: 30_000,
    });
    if (run.status !== 0) {
      throw new Error(`driver exited with ${run.status}: ${run.stderr}`);
    }
    const lines = run.stdout.replace(/\n$/, "").split("\n");
    const line = (key: string): string => {
      const found = lines.find((l) => l.startsWith(`${key}=`));
      if (!found) throw new Error(`no line for ${key} in:\n${run.stdout}`);
      return found;
    };

    // 1. A tap: the commit comes 1.2 s to 1.5 s after the last voiced sample.
    const tap = line("tap");
    expect(tap).toMatch(/^tap=committed_after_silence silence=\d+$/);
    const silence = Number(tap.slice(tap.indexOf("silence=") + "silence=".length));
    expect(silence).toBeGreaterThanOrEqual(1150);
    expect(silence).toBeLessThanOrEqual(1500);

    // 2. A hold: the commit at the release, under 150 ms, never before it.
    expect(line("hold")).toBe("hold=committed_at_release");

    // 3. A key that never reads down: a tap, committed by the silence.
    expect(line("unreadable")).toBe("unreadable=tap");

    // 4. A second tap inside an open request, past its first 300 ms: commit at once.
    expect(line("tap_again")).toBe("tap_again=committed_at_once");

    // 5. Three partials then the final: the same request id on the four, sequences 1, 2, 3.
    expect(line("partial")).toBe("partial=3 final=1 requestId=same");

    // 6. Leaving listening stamps the feedback clock.
    expect(line("clock")).toBe("clock=feedback");
  });
});
