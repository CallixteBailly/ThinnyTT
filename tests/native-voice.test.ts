import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The recogniser requests of the native shell are Objective-C over the Speech framework. The
// controller is compiled here with the same compiler the app uses, with stand-ins in place of
// the system recognisers, so nothing reaches Apple and no microphone is opened. Without clang
// (no command line tools) the shell could not be built either: the suite says so and moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const DRIVER = "voice-requests";
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

suite("native voice recogniser requests", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-voice-"));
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
        join(SRC, "tests", "voice-recognition-main.m"),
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

  test("each recogniser request stays open and is fed, a reply keeps the microphone closed, no emoji reaches the synthesizer, and the level is passed on in standby", () => {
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
    expect(run.stdout.replace(/\n$/, "").split("\n")).toEqual([
      "order request\tok",
      "standby request\tok",
      "after an error\tok",
      "wake handover\tok",
      "level in standby\t1.00",
      "level at rest\t0",
      "reply holds the microphone\tok",
      "interrupted reply stops\tok",
      "reply without emoji\tok",
      "called by name\tok",
      "preview path refused\tok",
      "preview sample plays\tok",
      "preview yields to speech\tok",
      "qwen sentences in order\tok",
      "qwen cut reply falls\tok",
      "qwen fallback to mac voice\tok",
      "qwen skips a failed sentence\tok",
    ]);
  });
});
