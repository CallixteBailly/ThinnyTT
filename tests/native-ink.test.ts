import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The marks of the guide mode are decided by a pure geometry (ThinnyInkOverlay.m: Foundation and
// CoreGraphics only) and shown on panels the shell owns. The geometry is compiled here with the
// compiler the app uses and driven line by line; the overlay cases apply one event, read the
// panels and clear at once, so no panel ever stays on a screen. Without clang (no command line
// tools) the shell could not be built either: the suite says so and moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
// Where the probe writes the pictures: the folder named by THINNY_INK_SHOTS when the runner
// sets it, a folder of the temporary directory otherwise. The folder of the variable belongs to
// the runner: it is never removed here.
const SHOTS = process.env.THINNY_INK_SHOTS
  ? String(process.env.THINNY_INK_SHOTS)
  : join(tmpdir(), "thinny-ink-shots");
const SHOTS_REMOVABLE = !process.env.THINNY_INK_SHOTS;

const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

suite("the ink of the guide", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-ink-"));
    const out = join(workDir, "ink");
    const build = spawnSync(
      "clang",
      [
        "-fobjc-arc",
        "-Wall",
        "-Wextra",
        "-Wno-unused-parameter",
        "-framework",
        "Foundation",
        // The panels and the layers of the overlay (AppKit, QuartzCore).
        "-framework",
        "Cocoa",
        "-framework",
        "QuartzCore",
        // The geometry of the shapes (CGRect) and the sheet bitmap.
        "-framework",
        "CoreGraphics",
        // The PNG of the sheet.
        "-framework",
        "ImageIO",
        "-I",
        join(SRC, "src"),
        "-o",
        out,
        join(SRC, "src", "ThinnyInkOverlay.m"),
        join(SRC, "tests", "ink-main.m"),
      ],
      { encoding: "utf8" },
    );
    if (build.status !== 0) {
      throw new Error(`clang failed:\n${build.stderr}`);
    }
    binary = out;
    mkdirSync(SHOTS, { recursive: true });
  }, 120_000);

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
    // Only the folder this suite owns by default: never the folder of THINNY_INK_SHOTS.
    if (SHOTS_REMOVABLE) rmSync(SHOTS, { recursive: true, force: true });
  });

  // The probe takes no argument: it reads its lines on stdin.
  const run = (lines: string[]): string[] => {
    if (!binary) throw new Error("ink not compiled");
    const result = spawnSync(binary, [], { input: lines.join("\n") + "\n", encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`ink probe exited with ${result.status}: ${result.stderr}`);
    }
    return result.stdout.replace(/\n$/, "").split("\n");
  };

  test("frames a mark inside its display, clips it at the edge and refuses what is outside", () => {
    expect(
      run([
        "frame point x=100 y=200 w=800 h=600",
        "frame point x=-50 y=200 w=800 h=600",
        "frame circle x=100 y=100 w=200 h=80",
        "frame circle x=780 y=580 w=200 h=80",
        "frame ring x=100 y=200 w=28 h=28",
        "frame ring x=780 y=580 w=28 h=28",
      ]),
    ).toEqual([
      "frame=84,184,32,32",
      "frame=null",
      "frame=92,92,216,96",
      "frame=772,572,28,28",
      // A ring follows its rect with 6 points of margin: a 28 x 28 rect gives a circle 40 wide.
      "frame=94,194,40,40",
      "frame=774,574,26,26",
    ]);
  });

  test("the arrow tail falls by default beside the tip, and turns when it would leave the display", () => {
    expect(run(["arrow x=400 y=300", "arrow x=20 y=20"])).toEqual([
      "tip=400,300 tail=280,440",
      "tip=20,20 tail=140,160",
    ]);
  });

  test("a null or a container in the numbers of a shape is skipped, never fatal", () => {
    expect(
      run([
        // Shapes whose required numbers hold a null or a container are skipped whole.
        "overlay bad",
        // An arrow whose optional tail (fromX, fromY) holds a null falls on the default tail.
        "overlay badtail",
        // A clearAll that holds a container is read as false, without killing the shell.
        "overlay badclear",
        "overlay panels",
        // ttlMs 0 with no shape and clearAll true is the order to clear.
        "overlay applyclear",
        "overlay panels",
      ]),
    ).toEqual(["bad=ok", "badtail=ok", "badclear=ok", "panels=1", "panels=0"]);
  });

  test("renders the marks on a light ground and on a dark grey one", () => {
    const png = join(SHOTS, "ink-light.png");
    expect(run([`render ${png}`])).toEqual(["render=ok"]);
    expect(statSync(png).size).toBeGreaterThan(0);
    expect(statSync(join(SHOTS, "ink-dark.png")).size).toBeGreaterThan(0);
  });

  test("the overlay holds one panel while ink is on the screen and clears it at once", () => {
    expect(
      run([
        "overlay apply",
        "overlay panels",
        // ttlMs 0 with no shape and clearAll true is the order to clear.
        "overlay applyclear",
        "overlay panels",
        "overlay apply",
        "overlay clear",
        "overlay panels",
      ]),
    ).toEqual(["panels=1", "panels=0", "panels=0"]);
  });

  test("the panel of the overlay covers its display and holds one layer of mark after an event", () => {
    const lines = run(["overlay probe", "overlay applyclear", "overlay panels"]);
    expect(lines).toHaveLength(2);
    const match = lines[0].match(
      /^panel=(-?\d+),(-?\d+),(\d+),(\d+) sublayers=(\d+) screen=(-?\d+),(-?\d+),(\d+),(\d+)$/,
    );
    expect(match).not.toBeNull();
    if (!match) return;
    // The panel of the overlay sits exactly on the frame of its display, and the event left
    // one layer of mark on its canvas.
    expect(match.slice(1, 5)).toEqual(match.slice(6, 10));
    expect(Number(match[5])).toBe(1);
    // The event was cleared at once, as the panel count case does.
    expect(lines[1]).toBe("panels=0");
  });
});
