import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

// The console palette of the native shell is Foundation and AppKit, compiled here with the same
// compiler the app uses and driven line by line. Without clang (no command line tools) the shell
// could not be built either: the suite says so and moves on. The harness keeps its keys in the
// standard defaults of its own process name and resets them itself on every run.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

suite("native console palette", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-palette-"));
    const out = join(workDir, "palette-main");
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
        "AppKit",
        "-I",
        join(SRC, "src"),
        "-o",
        out,
        join(SRC, "src", "ThinnyConsolePalette.m"),
        join(SRC, "tests", "palette-main.m"),
      ],
      { encoding: "utf8" },
    );
    if (build.status !== 0) {
      throw new Error(`clang failed:\n${build.stderr}`);
    }
    binary = out;
  });

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
    // The keys of the palette live in the defaults of the harness process name: nothing left behind.
    try {
      rmSync(join(homedir(), "Library", "Preferences", "palette-main.plist"), { force: true });
    } catch {
      // A plist that refused to go changes nothing: the harness wiped its own keys anyway.
    }
  });

  const run = (lines: string[]): string[] => {
    if (!binary) throw new Error("palette not compiled");
    const result = spawnSync(binary, { input: lines.join("\n") + "\n", encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`palette exited with ${result.status}: ${result.stderr}`);
    }
    return result.stdout.replace(/\n$/, "").split("\n");
  };

  test("refuses an invalid token and keeps the default of the dark palette", () => {
    expect(
      run([
        "reset",
        'apply\t{"tokens":{"--console-ground":"not-a-color","--console-surface":123,"--console-strip":""}}',
        "apply\tnot json",
        "get\t--console-ground",
        "color\t--console-ground",
        "color\t--console-strip",
        "mode",
        "drain",
      ]),
    ).toEqual(["ok", "0", "0", "-", "#1f1e1c", "#2e2d29", "dark", "0"]);
  });

  test("stores a valid message and reads it back, the defaults serving what was never sent", () => {
    expect(
      run([
        "reset",
        'apply\t{"theme":"light","mode":"light","tokens":{"--console-ground":"#F2EFE7","--signal-yellow":"#f2b705","--mark-yellow":"#5F4200"},"appearance":{"scheme":"auto","light":"light","dark":"night"}}',
        "get\t--console-ground",
        "get\t--signal-yellow",
        "get\t--mark-yellow",
        "themeid",
        "mode",
        "appearance",
        "color\t--console-ground",
        "color\t--signal-yellow",
        "color\t--mark-yellow",
        "get\t--console-surface",
        "color\t--console-surface",
        "drain",
      ]),
    ).toEqual([
      "ok",
      "1",
      "#f2efe7",
      // A token equal to the default writes no key: the default still serves it.
      "-",
      "#5f4200",
      "light",
      "light",
      "auto | light | night",
      "#f2efe7",
      "#f2b705",
      "#5f4200",
      "-",
      "#262522",
      "1",
    ]);
  });

  test("posts the change notification once, and not again on the same message", () => {
    expect(
      run([
        "reset",
        "drain",
        'apply\t{"mode":"dark","tokens":{"--console-ground":"#101010"}}',
        "drain",
        'apply\t{"mode":"dark","tokens":{"--console-ground":"#101010"}}',
        "drain",
        'apply\t{"tokens":{"--console-ground":"bogus"}}',
        "drain",
        'apply\t{"mode":"dark","tokens":{"--console-ground":"#101010"},"appearance":{"scheme":"auto","light":"light","dark":"night"}}',
        "drain",
        'apply\t{"mode":"dark","tokens":{"--console-ground":"#101010"},"appearance":{"scheme":"auto","light":"light","dark":"night"}}',
        "drain",
      ]),
    ).toEqual(["ok", "0", "1", "1", "0", "0", "0", "0", "1", "1", "0", "0"]);
  });

  test("keeps the appearance stored when a message brings none or a broken one", () => {
    expect(
      run([
        "reset",
        'apply\t{"mode":"dark","appearance":{"scheme":"light","light":"sepia","dark":"night"}}',
        "appearance",
        'apply\t{"mode":"dark","appearance":null}',
        "appearance",
        'apply\t{"mode":"dark","appearance":"junk"}',
        "appearance",
        'apply\t{"mode":"dark","appearance":{"scheme":"auto","light":"glacier","dark":"night"}}',
        "appearance",
      ]),
    ).toEqual([
      "ok",
      "1",
      "light | sepia | night",
      "0",
      "light | sepia | night",
      "0",
      "light | sepia | night",
      "1",
      "auto | glacier | night",
    ]);
  });

  test("says whether the Mac itself looks dark, whatever the shell keeps", () => {
    expect(["0", "1"]).toContain(run(["reset", "sysdark"])[1]);
  });
});
