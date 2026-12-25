import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The reload gate of the widget and the signature of the slime state are pure Foundation, so
// they are compiled here with the same compiler the app uses and driven line by line. Without
// clang (no command line tools) the shell could not be built either: the suite says so and
// moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

suite("native widget reload gate", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-widget-reload-"));
    const out = join(workDir, "widget-reload");
    const build = spawnSync(
      "clang",
      [
        "-fobjc-arc",
        "-Wall",
        "-Wextra",
        "-Wno-unused-parameter",
        "-framework",
        "Foundation",
        "-I",
        join(SRC, "src"),
        "-o",
        out,
        join(SRC, "src", "WidgetGlance.m"),
        join(SRC, "src", "ThinnyModels.m"),
        join(SRC, "src", "VoiceLog.m"),
        join(SRC, "tests", "widget-reload-main.m"),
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
  });

  // One line per call on the gate: running, waiting, failed, the status of the last result
  // ("-" when none), its session id, the subtitle of the slime (never part of the signature)
  // and the time in seconds. The answer is 1 when WidgetKit is asked to reload, 0 otherwise.
  const run = (lines: string[]): string[] => {
    if (!binary) throw new Error("gate not compiled");
    const result = spawnSync(binary, { input: lines.join("\n") + "\n", encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`gate exited with ${result.status}: ${result.stderr}`);
    }
    return result.stdout.replace(/\n$/, "").split("\n");
  };

  const ev = (running: number, waiting: number, failed: number, lastStatus: string, lastId: string, subtitle: string, now: number): string =>
    `ev\t${running}\t${waiting}\t${failed}\t${lastStatus}\t${lastId}\t${subtitle}\t${now}`;

  test("the first state reloads, and an unchanged state costs nothing while the window is open", () => {
    expect(
      run([
        ev(2, 0, 0, "-", "-", "Two sessions at work", 0),
        ev(2, 0, 0, "-", "-", "Two sessions at work", 5),
      ]),
    ).toEqual(["1", "0"]);
  });

  test("a change inside the fifteen seconds window is held, then flushed by the next event past it", () => {
    expect(
      run([
        ev(2, 0, 0, "-", "-", "start", 0),
        ev(1, 0, 0, "-", "-", "one session finished", 10),
        ev(1, 0, 0, "-", "-", "one session finished", 16),
      ]),
    ).toEqual(["1", "0", "1"]);
  });

  test("a finished session, the last result, counts as a change of its own", () => {
    expect(
      run([
        ev(1, 0, 0, "-", "-", "start", 0),
        ev(1, 0, 0, "completed", "s1", "a run ended", 10),
        ev(1, 0, 0, "completed", "s1", "a run ended", 31),
        ev(1, 0, 0, "completed", "s1", "a run ended", 33),
      ]),
    ).toEqual(["1", "0", "1", "0"]);
  });

  test("the subtitle alone never reloads, and a count change past the window does", () => {
    expect(
      run([
        ev(1, 0, 0, "-", "-", "one phrase", 0),
        ev(1, 0, 0, "-", "-", "another phrase", 4),
        ev(1, 0, 2, "-", "-", "another phrase", 20),
      ]),
    ).toEqual(["1", "0", "1"]);
  });

  test("waiting approvals and a new last result are held inside the window and never stack reloads", () => {
    expect(
      run([
        ev(1, 0, 0, "-", "-", "start", 0),
        ev(1, 2, 0, "error", "s2", "an approval waits, a run failed", 4),
        ev(1, 2, 0, "completed", "s3", "another run ended", 8),
        ev(1, 2, 0, "completed", "s3", "another run ended", 16),
      ]),
    ).toEqual(["1", "0", "0", "1"]);
  });

  // The rehearsal marker: a bundle built with THINNY_BUILD_DIR carries Contents/Resources/
  // rehearsal.txt, and its shell must then neither register the bundle nor reload the widget,
  // even if someone launches the rehearsal by hand.
  const bundleIn = (name: string, withAppex: boolean): string => {
    const bundle = join(workDir, name);
    mkdirSync(join(bundle, "Contents", "PlugIns", "ThinnyWidget.appex"), { recursive: true });
    if (!withAppex) rmSync(join(bundle, "Contents", "PlugIns", "ThinnyWidget.appex"), { recursive: true });
    return bundle;
  };

  test("a bundle with the marker is a rehearsal: no registration decision, whatever it carries", () => {
    const marked = bundleIn("marked.app", true);
    expect(run([`mark\t${marked}`, `rehearsal\t${marked}`, `decision\t${marked}`])).toEqual([
      "marked",
      "1",
      "rehearsal",
    ]);
  });

  test("a bundle without the marker decides as before: nothing without an appex, a run with one", () => {
    const plain = bundleIn("plain.app", false);
    const withAppex = bundleIn("appex.app", true);
    expect(run([`decision\t${plain}`, `decision\t${withAppex}`, `rehearsal\t${withAppex}`])).toEqual([
      "missing-appex",
      "run",
      "0",
    ]);
  });

  test("the marker path is the one the build writes: Contents/Resources/rehearsal.txt", () => {
    const bundle = bundleIn("path.app", false);
    expect(run([`marker\t${bundle}`])).toEqual([join(bundle, "Contents", "Resources", "rehearsal.txt")]);
  });
});
