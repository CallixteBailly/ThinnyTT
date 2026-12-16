import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// What the floating Slime shows is decided without drawing (ThinnySlime.m): the tone of its body,
// the sessions around it, the badge of its corner. That logic is compiled here with the compiler
// the app uses and driven line by line; the probe holds the geometric checks written on the real
// geometry, so these tests read verdicts and not constants. Without clang (no command line tools)
// the shell could not be built either: the suite says so and moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

// The probe takes no argument: it reads its lines on stdin.
const PROBE_ARGS: string[] = [];

const session = (id: string, status: string) => ({
  id,
  title: id,
  projectName: "P",
  agentType: "claude",
  status,
  lastSummary: "",
  updatedAt: "2026-12-15T10:00:00.000Z",
});

const state = (sessions: unknown[], approvals = 0, count: number = sessions.length) => ({
  mood: "idle",
  activeSessionCount: count,
  runningCount: 0,
  pendingApprovalCount: approvals,
  errorCount: 0,
  subtitle: "",
  activeSessions: sessions,
  pendingApprovals: Array.from({ length: approvals }, (_, n) => ({ id: `apr-${n}`, sessionId: "s-0", toolName: "Bash" })),
});

suite("the floating Slime", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-slime-"));
    const out = join(workDir, "slime");
    const build = spawnSync(
      "clang",
      [
        "-fobjc-arc",
        "-Wall",
        "-Wextra",
        "-Wno-unused-parameter",
        "-framework",
        "Foundation",
        // The geometry of the dots (CGRect) lives in CoreGraphics.
        "-framework",
        "CoreGraphics",
        "-I",
        join(SRC, "src"),
        "-o",
        out,
        join(SRC, "src", "ThinnyModels.m"),
        join(SRC, "src", "ThinnySlime.m"),
        join(SRC, "tests", "slime-main.m"),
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

  const run = (lines: string[]): string[] => {
    if (!binary) throw new Error("slime not compiled");
    const result = spawnSync(binary, PROBE_ARGS, { input: lines.join("\n") + "\n", encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`slime probe exited with ${result.status}: ${result.stderr}`);
    }
    return result.stdout.replace(/\n$/, "").split("\n");
  };

  const looks = (moods: string[]) => run(moods.map((mood) => `look\t${mood}`));
  const styles = (statuses: string[]) => run(statuses.map((status) => `style\t${status}`));
  const free = (count: number, badge: number) => run([`free\t${count}\t${badge}`])[0];
  const badge = (payload: unknown) => run([`badge\t${JSON.stringify(payload)}`])[0];
  const orbit = (...pairs: [string, string][]) =>
    run([`orbit\t${JSON.stringify(state(pairs.map(([id, status]) => session(id, status))))}`])[0];

  test("wears the tones of the console: grey at rest, yellow at work, red on failure", () => {
    expect(looks(["idle", "standby", "working", "listening", "speaking", "thinking", "needs_approval", "error", "later", "-"])).toEqual([
      "827f76 0",
      "827f76 0",
      "f2b705 0",
      "f2b705 0",
      "f2b705 0",
      "f2d27a 0",
      "f2b705 1",
      "f06a6f 1",
      // A mood the shell does not know rests; it never invents a colour.
      "827f76 0",
      "827f76 0",
    ]);
  });

  test("tells a session as the console tells its state, and a session that waits as an open ring", () => {
    expect(styles(["running", "waiting_approval", "error", "completed", "idle", "later", "-"])).toEqual([
      "f2b705 0",
      "f2b705 1",
      "f06a6f 0",
      "4cc38a 0",
      "827f76 0",
      "827f76 0",
      "827f76 0",
    ]);
    const words = (statuses: string[]) => statuses.map((status) => `word\t${status}`);
    const statuses = ["running", "waiting_approval", "error", "completed", "idle"];
    expect(run(["lang\tfr", ...words(statuses), "lang\ten", ...words(statuses)])).toEqual([
      "En cours",
      "Accord attendu",
      "En échec",
      "Terminée",
      "Au repos",
      "Running",
      "Waiting for your OK",
      "Failed",
      "Done",
      "Idle",
    ]);
  });

  test("ranks the sessions by what the owner is needed for, and keeps the order of the daemon inside a rank", () => {
    expect(
      orbit(
        ["done-1", "completed"],
        ["run-1", "running"],
        ["fail-1", "error"],
        ["wait-1", "waiting_approval"],
        ["idle-1", "idle"],
        ["run-2", "running"],
        ["fail-2", "error"],
        ["wait-2", "waiting_approval"],
      ),
    ).toBe("wait-1 wait-2 run-1 run-2 fail-1 fail-2 done-1 idle-1");
    expect(orbit()).toBe("");
  });

  test("draws ten dots at the most, and leaves out the least urgent", () => {
    const many: [string, string][] = Array.from({ length: 12 }, (_, n) => [`done-${n}`, "completed"]);
    expect(orbit(...many, ["run-1", "running"], ["wait-1", "waiting_approval"])).toBe(
      ["wait-1", "run-1", ...many.slice(0, 8).map(([id]) => id)].join(" "),
    );
  });

  test("keeps every dot clear of the badge, of the other dots and of the edge, from one session to ten", () => {
    // A badge of one, two and three figures, and none at all.
    for (let count = 1; count <= 10; count += 1) {
      for (const shown of [0, 3, 12, 150]) {
        expect(free(count, shown)).toBe("ok");
      }
    }
    // A single session sits at the middle of the arc, under the body on its left, where nothing else is drawn.
    expect(run(["nodes\t1"])[0]).toBe("39.19 18.30");
  });

  test("keeps the ring of the microphone inside the dots, whatever it hears", () => {
    expect(run(Array.from({ length: 11 }, (_, count) => `clear\t${count}`))).toEqual(Array.from({ length: 11 }, () => "ok"));
    // The echo grows from 4 to 7 points outside the body, and no further.
    expect(run(["spread\t-1", "spread\t0", "spread\t0.5", "spread\t1", "spread\t2"])).toEqual(["1.1143", "1.1143", "1.1571", "1.2000", "1.2000"]);
  });

  test("counts in the badge what needs the owner: the approvals that wait, else the open sessions", () => {
    // Count, tone of the badge, figure, then its rectangle in the 128 x 128 view.
    expect(badge(state([]))).toBe("0 0 0 86 83 22 22");
    expect(badge(state([session("a", "running"), session("b", "idle")]))).toBe("2 0 2 86 83 22 22");
    // An approval outranks the count of the sessions, and turns the badge yellow.
    expect(badge(state([session("a", "running"), session("b", "idle")], 1))).toBe("1 1 1 86 83 22 22");
    expect(badge(state([], 3))).toBe("3 1 3 86 83 22 22");
    // A daemon that counts nothing still lists them: its list is not contradicted.
    expect(badge(state([session("a", "running"), session("b", "idle"), session("c", "error")], 0, 0))).toBe("3 0 3 86 83 22 22");
    // Beyond ninety nine the badge widens and stops counting.
    const hundred = Array.from({ length: 100 }, (_, n) => session(`s-${n}`, "completed"));
    expect(badge(state(hundred))).toBe("100 0 99+ 83 83 28 22");
  });
});
