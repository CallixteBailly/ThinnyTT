import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GlancePayload } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { WidgetGlanceWriter, widgetGlancePath, type WidgetGlanceWriterOptions } from "../src/widget-glance";

/** A false home per test: the real home of the machine is never touched. */
let home = "";

afterEach(() => {
  if (home) {
    rmSync(home, { recursive: true, force: true });
    home = "";
  }
});

function falseHome(): string {
  home = mkdtempSync(join(tmpdir(), "thinny-widget-glance-"));
  return home;
}

/** A glance the tests write, the six keys of the payload and nothing else. */
function glanceFixture(overrides: Partial<GlancePayload> = {}): GlancePayload {
  return {
    generatedAt: "2026-12-25T12:00:00.000Z",
    running: [],
    waiting: 0,
    failed: 0,
    last: null,
    nextRun: null,
    ...overrides,
  };
}

/** The glance a file holds, read back. */
function readGlance(path: string): GlancePayload {
  return JSON.parse(readFileSync(path, "utf8")) as GlancePayload;
}

/**
 * A writer built as on a Mac. The gate of the platform is read in the constructor alone, so the
 * tests of the write run on every system: the runner of Linux proves the same logic, and the
 * case of the gate is read apart, by the test of a machine that is not a Mac.
 */
function macWriter(options: WidgetGlanceWriterOptions): WidgetGlanceWriter {
  const realPlatform = process.platform;
  Object.defineProperty(process, "platform", { value: "darwin" });
  try {
    return new WidgetGlanceWriter(options);
  } finally {
    Object.defineProperty(process, "platform", { value: realPlatform });
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("widgetGlancePath", () => {
  test("names the Application Support folder of the container of the widget extension", () => {
    expect(widgetGlancePath("/home/tester")).toBe(
      "/home/tester/Library/Containers/com.thinnytt.app.Widget/Data/Library/Application Support/ThinnyTT/glance.json",
    );
  });
});

describe("WidgetGlanceWriter", () => {
  test("the first update creates the folders and writes the glance after the wait", async () => {
    const path = widgetGlancePath(falseHome());
    const writer = macWriter({ home, delayMs: 20 });
    expect(existsSync(path)).toBe(false);

    writer.update(glanceFixture({ waiting: 1 }));
    expect(existsSync(path)).toBe(false);
    await wait(80);

    expect(readGlance(path).waiting).toBe(1);
    expect(readGlance(path).generatedAt).toBe("2026-12-25T12:00:00.000Z");
    // The write landed in one piece: the temporary file is gone after the rename.
    expect(readdirSync(join(path, ".."))).toEqual(["glance.json"]);
  });

  test("a second update with the same glance writes nothing", async () => {
    const path = widgetGlancePath(falseHome());
    const writer = macWriter({ home, delayMs: 20 });
    writer.update(glanceFixture());
    await wait(80);

    const before = statSync(path).mtimeMs;
    writer.update(glanceFixture());
    await wait(80);

    expect(existsSync(path)).toBe(true);
    expect(statSync(path).mtimeMs).toBe(before);
  });

  test("a change is written after the wait, and the last change wins", async () => {
    const path = widgetGlancePath(falseHome());
    const writer = macWriter({ home, delayMs: 20 });
    writer.update(glanceFixture({ waiting: 0 }));
    await wait(80);
    const before = statSync(path).mtimeMs;

    // A change is not written at once: the file still holds the glance written before.
    writer.update(glanceFixture({ waiting: 2 }));
    expect(readGlance(path).waiting).toBe(0);

    // Two changes in the same window: the timer restarts, the last glance is the one written.
    writer.update(glanceFixture({ waiting: 3 }));
    await wait(80);

    expect(readGlance(path).waiting).toBe(3);
    expect(statSync(path).mtimeMs).toBeGreaterThanOrEqual(before);
  });

  test("a folder that cannot be written prints an error and throws nothing", () => {
    const path = widgetGlancePath(falseHome());
    // A file where a folder is needed: the container itself cannot be created.
    mkdirSync(join(home, "Library"), { recursive: true });
    writeFileSync(join(home, "Library", "Containers"), "not a folder");

    const errors: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args.map((arg) => String(arg)).join(" "));
    };
    const writer = macWriter({ home, delayMs: 20 });
    try {
      writer.update(glanceFixture({ failed: 4 }));
      writer.flush();
    } finally {
      console.error = original;
    }

    expect(existsSync(path)).toBe(false);
    expect(errors.some((line) => line.includes("widget-glance"))).toBe(true);
  });

  test("a write that failed is tried again by the flush, and remembered only once it lands", () => {
    const path = widgetGlancePath(falseHome());
    mkdirSync(join(home, "Library"), { recursive: true });
    writeFileSync(join(home, "Library", "Containers"), "not a folder");

    const errors: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args.map((arg) => String(arg)).join(" "));
    };
    const writer = macWriter({ home, delayMs: 20 });
    try {
      writer.update(glanceFixture({ waiting: 7 }));
      writer.flush();
      expect(existsSync(path)).toBe(false);

      // The blocker is gone: the flush writes what still waits, the same glance as before.
      rmSync(join(home, "Library", "Containers"));
      writer.flush();
    } finally {
      console.error = original;
    }

    expect(readGlance(path).waiting).toBe(7);
    expect(errors.filter((line) => line.includes("widget-glance"))).toHaveLength(1);

    // The successful write is the one remembered: the same glance schedules nothing more.
    const after = statSync(path).mtimeMs;
    writer.update(glanceFixture({ waiting: 7 }));
    writer.flush();
    expect(statSync(path).mtimeMs).toBe(after);
  });

  test("a write that failed is tried again by the next update, the same content included", async () => {
    const path = widgetGlancePath(falseHome());
    mkdirSync(join(home, "Library"), { recursive: true });
    writeFileSync(join(home, "Library", "Containers"), "not a folder");

    const errors: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args.map((arg) => String(arg)).join(" "));
    };
    const writer = macWriter({ home, delayMs: 20 });
    let failureSeen = false;
    try {
      // The timer fires into the blocker: the write fails and the glance stays pending.
      writer.update(glanceFixture({ waiting: 8 }));
      await wait(80);
      failureSeen = errors.some((line) => line.includes("widget-glance"));
    } finally {
      console.error = original;
    }
    expect(existsSync(path)).toBe(false);
    expect(failureSeen).toBe(true);

    // The blocker is gone: the same content, given again, is written this time.
    rmSync(join(home, "Library", "Containers"));
    writer.update(glanceFixture({ waiting: 8 }));
    await wait(80);
    expect(readGlance(path).waiting).toBe(8);

    // And from here the usual rule holds again: the same glance writes nothing.
    const after = statSync(path).mtimeMs;
    writer.update(glanceFixture({ waiting: 8 }));
    await wait(80);
    expect(statSync(path).mtimeMs).toBe(after);
  });

  test("the folders land at 0700 and the file at 0600, like everything the daemon writes", async () => {
    const path = widgetGlancePath(falseHome());
    const writer = macWriter({ home, delayMs: 20 });
    writer.update(glanceFixture({ waiting: 1 }));
    await wait(80);

    // The rename keeps the mode of the temporary file: the one writeFileSync sets it.
    const modeOf = (p: string) => statSync(p).mode & 0o777;
    expect(modeOf(path)).toBe(0o600);
    expect(modeOf(join(path, ".."))).toBe(0o700);
    expect(readGlance(path).waiting).toBe(1);
  });

  test("a machine that is not a Mac writes nothing", () => {
    const path = widgetGlancePath(falseHome());
    const realPlatform = process.platform;
    Object.defineProperty(process, "platform", { value: "linux" });
    try {
      // The bare constructor: this test is the one that reads the gate of the platform.
      const writer = new WidgetGlanceWriter({ home, delayMs: 20 });
      writer.update(glanceFixture({ waiting: 1 }));
      writer.flush();
      // No timer, no folder, no file: nothing was scheduled and nothing was created.
      expect(existsSync(path)).toBe(false);
    } finally {
      Object.defineProperty(process, "platform", { value: realPlatform });
    }
    expect(existsSync(join(home, "Library"))).toBe(false);
  });

  test("the file holds the keys of the glance payload and nothing else", async () => {
    const path = widgetGlancePath(falseHome());
    const writer = macWriter({ home, delayMs: 20 });
    writer.update(
      glanceFixture({
        running: [{ id: "s-1", title: "At work", agent: "claude", projectName: "ThinnyTT", since: null }],
        last: { id: "s-2", title: "Done", agent: "zcode", state: "completed", at: null },
        nextRun: { id: "task-1", title: "Nightly", at: "2099-01-01T08:00:00.000Z" },
      }),
    );
    await wait(80);

    const payload = readGlance(path);
    expect(Object.keys(payload)).toEqual(["generatedAt", "running", "waiting", "failed", "last", "nextRun"]);
    expect(Object.keys(payload.running[0])).toEqual(["id", "title", "agent", "projectName", "since"]);
    const last = payload.last;
    if (!last) throw new Error("the glance lost its last result");
    expect(Object.keys(last)).toEqual(["id", "title", "agent", "state", "at"]);
    const nextRun = payload.nextRun;
    if (!nextRun) throw new Error("the glance lost its next run");
    expect(Object.keys(nextRun)).toEqual(["id", "title", "at"]);
  });

  test("the final write at shutdown happens at once, and the timer is not left behind", async () => {
    const path = widgetGlancePath(falseHome());
    const writer = macWriter({ home, delayMs: 20 });
    writer.update(glanceFixture({ waiting: 1 }));
    await wait(80);

    // A change that has not waited its two seconds yet: the shutdown writes it now.
    writer.update(glanceFixture({ waiting: 5 }));
    expect(readGlance(path).waiting).toBe(1);
    writer.flush();
    expect(readGlance(path).waiting).toBe(5);

    // The timer of the change is gone: nothing overwrites the file after the flush.
    const after = statSync(path).mtimeMs;
    await wait(80);
    expect(statSync(path).mtimeMs).toBe(after);
  });
});

describe("the orchestrator wiring", () => {
  test("each emission hands the glance to the writer, and the shutdown flushes it", async () => {
    const path = widgetGlancePath(falseHome());
    // A delay longer than the test: only the flush of the shutdown may write here.
    const writer = macWriter({ home, delayMs: 60_000 });
    const db = new ThinnyDatabase(":memory:");
    const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, widgetGlance: writer });
    await orchestrator.init();
    let closed = false;
    try {
      const created = db.createSession({
        projectId: null,
        projectName: "ThinnyTT",
        agentType: "claude",
        cwd: "/tmp/widget-glance",
        title: "At work",
        status: "running",
        updatedAt: "2026-12-25T12:00:00.000Z",
      });

      orchestrator.emitSlimeState();
      // The emission scheduled the write; the two seconds are not over yet.
      expect(existsSync(path)).toBe(false);

      await orchestrator.shutdown();
      closed = true;
      const payload = readGlance(path);
      expect(payload.running.map((session) => session.id)).toEqual([created.id]);
      expect(payload.waiting).toBe(0);
    } finally {
      if (!closed) await orchestrator.shutdown();
    }
  });

  test("an orchestrator built without a writer writes no glance anywhere", async () => {
    const path = widgetGlancePath(falseHome());
    const db = new ThinnyDatabase(":memory:");
    const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false });
    await orchestrator.init();
    try {
      orchestrator.emitSlimeState();
      await wait(80);
      expect(existsSync(path)).toBe(false);
    } finally {
      await orchestrator.shutdown();
    }
  });
});
