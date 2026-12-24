// @daemon-test macos
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

// The real worker, without a model: its protocol on a fake input. Skipped when the environment
// of the engine is not installed on this Mac (the models are 9 GB).
const PYTHON = process.env.THINNY_TEST_TTS_PYTHON ?? join(homedir(), ".thinnytt", "tts-engine", "venv", "bin", "python");
const SCRIPT = join(import.meta.dir, "..", "tts", "qwen_worker.py");
const installed = existsSync(PYTHON);

describe("the worker of Qwen3-TTS", () => {
  test("the source holds the three repos and no em dash", () => {
    const source = readFileSync(SCRIPT, "utf8");
    for (const repo of ["CustomVoice-8bit", "VoiceDesign-8bit", "Base-8bit"]) expect(source).toContain(repo);
    expect(source).not.toContain("\u2014");
  });

  test.skipIf(!installed)("its selftest answers hello, status, and refuses an empty text", () => {
    const run = Bun.spawnSync([PYTHON, SCRIPT, "--selftest"], { stdout: "pipe", stderr: "pipe" });
    const lines = run.stdout.toString().trim().split("\n").map((line) => JSON.parse(line));
    expect(run.exitCode).toBe(0);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ id: "1", ok: true, result: { mlxAudio: "0.6.12" } });
    expect(lines[1].ok).toBe(true);
    expect(Object.keys(lines[1].result.models).sort()).toEqual(["base", "custom_voice", "voice_design"]);
    expect(lines[2]).toMatchObject({ id: "3", ok: false, error: { code: "bad_request" } });
  }, 60_000);

  test.skipIf(!installed)("a line that is not a request makes it exit with 2", async () => {
    const out = mkdtempSync(join(tmpdir(), "thinny-tts-worker-"));
    try {
      const proc = Bun.spawn([PYTHON, SCRIPT, "--out", out], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
      proc.stdin.write("not json\n");
      proc.stdin.flush();
      proc.stdin.end();
      expect(await proc.exited).toBe(2);
      const lines = (await new Response(proc.stdout).text()).trim().split("\n").map((line) => JSON.parse(line));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ ok: false, error: { code: "bad_request" } });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);

  test.skipIf(!installed)("an exception nobody caught makes it exit with 3", () => {
    // A folder that cannot be created: main() fails before any request, nothing is written anywhere.
    const run = Bun.spawnSync([PYTHON, SCRIPT, "--out", "/dev/null/thinny-tts-nope/x"], { stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(3);
    expect(run.stdout.toString()).toBe("");
  }, 60_000);
});
