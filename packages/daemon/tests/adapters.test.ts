import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAdapter } from "../src/adapters/claude";
import { HermesAdapter } from "../src/adapters/hermes";
import { ZCodeAdapter } from "../src/adapters/zcode";
import { readBinaryVersion, resolveBinaryPath } from "../src/adapters/types";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-adapters-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("External agent read-only discovery", () => {
  test("ClaudeAdapter discovers sessions and loads transcript messages from JSONL", async () => {
    const root = createTempDir();
    const projectDir = join(root, "-tmp-demo-project");
    mkdirSync(projectDir, { recursive: true });

    const jsonlPath = join(projectDir, "claude-sess-1.jsonl");
    const lines = [
      JSON.stringify({
        type: "user",
        sessionId: "claude-sess-1",
        cwd: "/tmp/demo-project",
        timestamp: "2026-12-01T09:00:00.000Z",
        message: { content: "Add dark mode support to settings" },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "claude-sess-1",
        cwd: "/tmp/demo-project",
        timestamp: "2026-12-01T09:01:00.000Z",
        message: {
          content: [
            { type: "tool_use", name: "Edit", input: { file: "settings.ts" } },
            { type: "text", text: "Dark mode option has been added." },
          ],
        },
      }),
    ];
    writeFileSync(jsonlPath, `${lines.join("\n")}\n`, "utf8");

    const adapter = new ClaudeAdapter({ projectsDir: root });
    const discovered = await adapter.discoverSessions();
    expect(discovered.length).toBe(1);
    expect(discovered[0]!.nativeSessionId).toBe("claude-sess-1");
    expect(discovered[0]!.cwd).toBe("/tmp/demo-project");
    expect(discovered[0]!.title).toContain("Add dark mode support");
    expect(discovered[0]!.lastSummary).toContain("Dark mode option");

    const messages = await adapter.loadDiscoveredMessages("claude-sess-1", "/tmp/demo-project");
    expect(messages.length).toBe(3);
    expect(messages[0]!.role).toBe("user");
    expect(messages[1]!.role).toBe("tool");
    expect(messages[2]!.role).toBe("assistant");
  });

  test("ZCodeAdapter reads db.sqlite strictly read-only and filters deleted sessions", async () => {
    const root = createTempDir();
    const dbPath = join(root, "db.sqlite");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        directory TEXT,
        title TEXT,
        time_created INTEGER,
        time_updated INTEGER,
        time_archived INTEGER,
        time_deleted INTEGER,
        last_outcome TEXT
      );
    `);
    fixtureDb
      .query(
        `INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("zc-active", "/tmp/repo-z", "Refactor auth", 1764580000000, 1764580500000, null, null, "success");
    fixtureDb
      .query(
        `INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("zc-deleted", "/tmp/repo-z", "Old deleted", 1764580000000, 1764580500000, null, 1764580600000, "ok");
    fixtureDb.close();

    const adapter = new ZCodeAdapter({ dbPath });
    const discovered = await adapter.discoverSessions();
    expect(discovered.length).toBe(1);
    expect(discovered[0]!.nativeSessionId).toBe("zc-active");
    expect(discovered[0]!.title).toBe("Refactor auth");
    expect(discovered[0]!.status).toBe("completed");
  });

  test("HermesAdapter reads state.db strictly read-only and handles missing DB gracefully", async () => {
    const root = createTempDir();
    const missingAdapter = new HermesAdapter({ dbPath: join(root, "missing.db") });
    expect(await missingAdapter.discoverSessions()).toEqual([]);

    const dbPath = join(root, "state.db");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        title TEXT,
        display_name TEXT,
        cwd TEXT,
        started_at TEXT,
        ended_at TEXT,
        end_reason TEXT,
        model TEXT
      );
    `);
    fixtureDb
      .query(`INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        "hermes-1",
        "Deploy worker",
        "Deploy",
        "/tmp/worker",
        "2026-12-01T11:00:00.000Z",
        "2026-12-01T11:05:00.000Z",
        "completed",
        "claude-sonnet",
      );
    fixtureDb.close();

    const adapter = new HermesAdapter({ dbPath });
    const discovered = await adapter.discoverSessions();
    expect(discovered.length).toBe(1);
    expect(discovered[0]!.nativeSessionId).toBe("hermes-1");
    expect(discovered[0]!.title).toBe("Deploy worker");
    expect(discovered[0]!.status).toBe("completed");
  });
});

describe("Binary lookup and version probe", () => {
  test("gives up on time, and stops for good a program that ignores TERM", async () => {
    const root = createTempDir();
    // Hermes was seen surviving the TERM sent when its version ran late: no caller may wait for that.
    const started = performance.now();
    const version = await readBinaryVersion(
      "/bin/sh",
      ["-c", 'trap "" TERM; cd "$1"; sleep 1; touch still-alive', "sh", root],
      200,
    );
    expect(version).toBeNull();
    expect(performance.now() - started).toBeLessThan(1500);
    // Had the program survived, it would have written that file a second after it began.
    await Bun.sleep(1600);
    expect(existsSync(join(root, "still-alive"))).toBe(false);
  });

  test("returns the first line of a program that answers, and null for one that fails", async () => {
    expect(await readBinaryVersion("/bin/echo", ["2.1.202 (Claude Code)"])).toBe("2.1.202 (Claude Code)");
    expect(await readBinaryVersion("/bin/sh", ["-c", "exit 3"])).toBeNull();
    expect(await resolveBinaryPath("ls")).toBe("/bin/ls");
    expect(await resolveBinaryPath("definitely-not-a-binary-on-this-machine")).toBeNull();
  });
});
