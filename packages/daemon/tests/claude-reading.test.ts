import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAdapter } from "../src/adapters/claude";
import type { DiscoveredSession } from "../src/adapters/types";

const line = (record: Record<string, unknown>): string => `${JSON.stringify(record)}\n`;
const at = (minute: number, second: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}.000Z`;
const user = (text: string, extra: Record<string, unknown> = {}): string =>
  line({ type: "user", timestamp: at(0, 0), message: { role: "user", content: text }, ...extra });
const answer = (text: string, minute: number, second: number, content: unknown = [{ type: "text", text }]): string =>
  line({ type: "assistant", timestamp: at(minute, second), message: { role: "assistant", content } });

/** Sixty lines that say nothing: the reading of a transcript skips them, as it skipped an empty line. */
const blanks = (count: number): string => "   \n\n".repeat(count / 2);

/**
 * A transcript longer than the two windows of forty lines the reading keeps: blank lines on both
 * sides, one call of a subagent in the middle, its result further down, and a last answer at the end.
 */
function longTranscript(): string {
  const parts: string[] = [blanks(60)];
  parts.push(
    line({
      type: "user",
      sessionId: "sess-a",
      cwd: "/tmp/proj",
      timestamp: at(0, 1),
      message: { role: "user", content: "First order of the session" },
    }),
  );
  for (let second = 2; second < 62; second += 1) parts.push(answer(`Answer ${second}`, 0, second));
  parts.push(
    answer("", 1, 2, [
      {
        type: "tool_use",
        id: "toolu_1",
        name: "Agent",
        input: { description: "Read the tests", subagent_type: "explorer", prompt: "Read every test" },
      },
    ]),
  );
  for (let second = 3; second < 63; second += 3) parts.push(answer(`Answer ${second}`, 1, second));
  parts.push(
    line({
      type: "user",
      timestamp: at(2, 0),
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "Subagent done" }] },
      toolUseResult: { agentId: "abc123" },
    }),
  );
  parts.push(answer("Final answer", 2, 5));
  parts.push(blanks(60));
  return parts.join("");
}

let home = "";
let adapter: ClaudeAdapter | null = null;

afterEach(() => {
  adapter = null;
  if (home) {
    const gone = home;
    home = "";
    rmSync(gone, { recursive: true, force: true });
  }
});

/** A false home holding the folder of the projects of Claude Code, with the transcripts given. */
function claudeHome(transcripts: Record<string, string>): string {
  home = mkdtempSync(join(tmpdir(), "thinny-claude-"));
  const project = join(home, ".claude", "projects", "proj");
  mkdirSync(project, { recursive: true });
  for (const [name, content] of Object.entries(transcripts)) {
    writeFileSync(join(project, name), content);
  }
  return home;
}

const byNativeId = (sessions: DiscoveredSession[], nativeSessionId: string): DiscoveredSession | undefined =>
  sessions.find((session) => session.nativeSessionId === nativeSessionId);

describe("The reading of the transcripts of Claude Code", () => {
  test("keeps the head and the tail of a long transcript, and the call of a subagent in between", async () => {
    claudeHome({ "sess-a.jsonl": longTranscript() });
    const subagents = join(home, ".claude", "projects", "proj", "sess-a", "subagents");
    mkdirSync(subagents, { recursive: true });
    writeFileSync(
      join(subagents, "agent-abc123.jsonl"),
      user("Read every test") + answer("Subagent report", 1, 30),
    );
    adapter = new ClaudeAdapter({ home });

    const sessions = await adapter.discoverSessions();
    const mother = byNativeId(sessions, "sess-a");
    expect(mother).toBeDefined();
    // The first line that is not blank names the session, its folder and its order.
    expect(mother!.cwd).toBe("/tmp/proj");
    expect(mother!.title).toBe("First order of the session");
    // The last answer stands in the tail window, before the blank lines that end the file.
    expect(mother!.lastSummary).toBe("Final answer");

    const child = byNativeId(sessions, "proj/sess-a/agent-abc123");
    expect(child).toBeDefined();
    // The call that launched the child names it, found again by the agent its result line names.
    expect(child!.subagentTask).toBe("Read the tests");
    expect(child!.subagentType).toBe("explorer");
    expect(child!.parentNativeId).toBe("sess-a");
    expect(child!.lastSummary).toBe("Subagent report");
  });

  test("reads a transcript again only when its file changed", async () => {
    claudeHome({ "sess-a.jsonl": longTranscript() });
    adapter = new ClaudeAdapter({ home });

    const first = await adapter.discoverSessions();
    const again = await adapter.discoverSessions();
    // The folder of the projects weighs hundreds of megabytes and the reading runs twice a minute:
    // a file the marks of which did not move is not opened again.
    const before = byNativeId(first, "sess-a");
    expect(byNativeId(again, "sess-a")).toBe(before);
    expect(before).toBeDefined();

    const file = join(home, ".claude", "projects", "proj", "sess-a.jsonl");
    await Bun.sleep(10);
    appendFileSync(file, answer("A later answer", 3, 0));
    const afterChange = byNativeId(await adapter.discoverSessions(), "sess-a");
    expect(afterChange).not.toBe(before);
    expect(afterChange!.lastSummary).toBe("A later answer");
  });

  test("gives the event loop its turn between two transcripts: a timer runs during the reading", async () => {
    const transcripts: Record<string, string> = {};
    for (let index = 0; index < 40; index += 1) transcripts[`sess-${index}.jsonl`] = longTranscript();
    claudeHome(transcripts);
    // A test hands the turn over before every file; the daemon does so every few milliseconds.
    adapter = new ClaudeAdapter({ home, readSliceMs: 0 });

    let beats = 0;
    const beat = setInterval(() => {
      beats += 1;
    }, 1);
    try {
      const sessions = await adapter.discoverSessions();
      expect(sessions).toHaveLength(40);
    } finally {
      clearInterval(beat);
    }
    expect(beats).toBeGreaterThan(10);
  });
});

describe("The transcript of a session, read for its page", () => {
  /** Four hundred steps of an agent at work: enough lines for the reading to last more than a slice. */
  function workingTranscript(): string {
    const parts: string[] = [user("Read the store")];
    for (let step = 0; step < 100; step += 1) {
      parts.push(
        answer("", 0, 0, [
          { type: "tool_use", id: `toolu_${step}`, name: "Read", input: { file_path: `/tmp/proj/file-${step}.ts` } },
        ]),
      );
      parts.push(
        line({
          type: "user",
          timestamp: at(0, 0),
          message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${step}`, content: "ok" }] },
        }),
      );
      parts.push(answer(`Answer ${step}`, 0, 0));
    }
    return parts.join("");
  }

  test("reads a transcript again only when its file changed", async () => {
    claudeHome({ "sess-a.jsonl": workingTranscript() });
    let reads = 0;
    adapter = new ClaudeAdapter({
      home,
      // The reading is counted: the page of a session asks its transcript every four seconds.
      readTranscript: async (filePath) => {
        reads += 1;
        return readFileSync(filePath);
      },
    });

    const first = await adapter.loadDiscoveredMessages("sess-a", "/tmp/proj");
    expect(first.length).toBeGreaterThan(100);
    expect(first.at(-1)!.content).toBe("Answer 99");
    expect(reads).toBe(1);

    const again = await adapter.loadDiscoveredMessages("sess-a", "/tmp/proj");
    expect(again).toEqual(first);
    expect(reads).toBe(1);

    const file = join(home, ".claude", "projects", "proj", "sess-a.jsonl");
    await Bun.sleep(10);
    appendFileSync(file, answer("A later answer", 0, 1));
    const afterChange = await adapter.loadDiscoveredMessages("sess-a", "/tmp/proj");
    expect(reads).toBe(2);
    expect(afterChange.at(-1)!.content).toBe("A later answer");
  });

  test("gives the event loop its turn while it reads: a timer runs during the reading", async () => {
    claudeHome({ "sess-a.jsonl": workingTranscript() });
    adapter = new ClaudeAdapter({ home, readSliceMs: 0 });

    let beats = 0;
    const beat = setInterval(() => {
      beats += 1;
    }, 1);
    try {
      const messages = await adapter.loadDiscoveredMessages("sess-a", "/tmp/proj");
      expect(messages.length).toBeGreaterThan(100);
    } finally {
      clearInterval(beat);
    }
    expect(beats).toBeGreaterThan(10);
  });

  test("finds the first order of a session in the head of its transcript", async () => {
    claudeHome({ "sess-a.jsonl": longTranscript() });
    adapter = new ClaudeAdapter({ home });

    const opening = await adapter.readSessionOpening("sess-a");
    expect(opening?.text).toBe("First order of the session");
  });
});
