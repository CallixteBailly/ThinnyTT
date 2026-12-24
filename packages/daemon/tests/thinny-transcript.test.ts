import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LlmChatMessage } from "../src/llm-client";
import { openTranscript } from "../src/thinny-agent/transcript";

const SESSION_ID = "3f9b6d2e-1a4c-4b8d-9e2f-5c7a8b9d0e1f";

const tempParents: string[] = [];

afterEach(() => {
  while (tempParents.length > 0) {
    rmSync(tempParents.pop()!, { recursive: true, force: true });
  }
});

/** A fresh folder for the sessions of one test, cleaned up after the test. */
function sessionsDir(): string {
  const parent = mkdtempSync(join(tmpdir(), "thinny-transcript-"));
  tempParents.push(parent);
  return join(parent, "sessions");
}

describe("openTranscript", () => {
  test("a new transcript writes each appended message as one line", () => {
    const dir = sessionsDir();
    const transcript = openTranscript(dir, SESSION_ID);
    const first: LlmChatMessage = { role: "user", content: "hello" };
    const second: LlmChatMessage = { role: "assistant", content: "hi there" };

    transcript.append(first);
    transcript.append(second);

    expect(transcript.sessionId).toBe(SESSION_ID);
    expect(transcript.file).toBe(join(dir, `${SESSION_ID}.jsonl`));
    expect(existsSync(transcript.file)).toBe(true);
    expect(statSync(transcript.file).mode & 0o777).toBe(0o600);

    const lines = readFileSync(transcript.file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    for (const [index, line] of lines.entries()) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed.v).toBe(1);
      expect(parsed.kind).toBe("message");
      expect(typeof parsed.at).toBe("string");
      expect(Number.isNaN(Date.parse(parsed.at as string))).toBe(false);
      expect(parsed.message).toEqual(index === 0 ? first : second);
    }
    expect(transcript.messages()).toEqual([first, second]);
  });

  test("reopening the same session continues it", () => {
    const dir = sessionsDir();
    const first = openTranscript(dir, SESSION_ID);
    const message: LlmChatMessage = { role: "user", content: "hello" };
    const reply: LlmChatMessage = { role: "assistant", content: "hi there" };
    first.append(message);
    first.append(reply);

    const second = openTranscript(dir, SESSION_ID);
    expect(second.messages()).toEqual([message, reply]);
  });

  test("a long tool output comes back cut, head and tail, with the size of the cut", () => {
    const dir = sessionsDir();
    const transcript = openTranscript(dir, SESSION_ID);
    const content = "A".repeat(5000) + "B".repeat(10000) + "C".repeat(5000);
    transcript.append({ role: "tool", content, toolCallId: "call-1", toolName: "read" });

    const messages = transcript.messages();
    expect(messages).toHaveLength(1);
    const pruned = messages[0];
    expect(pruned.role).toBe("tool");
    expect(pruned.content.length).toBeLessThanOrEqual(8000);
    expect(pruned.content.startsWith(content.slice(0, 3800))).toBe(true);
    expect(pruned.content.endsWith(content.slice(-4000))).toBe(true);
    expect(pruned.content).toContain("... 12200 characters cut ...");
  });

  test("compact writes one compaction line and messages() replays the summary in its place", () => {
    const dir = sessionsDir();
    const transcript = openTranscript(dir, SESSION_ID);
    transcript.append({ role: "user", content: "first" });
    transcript.append({ role: "assistant", content: "second" });
    transcript.append({ role: "user", content: "third" });
    expect(readFileSync(transcript.file, "utf8").trim().split("\n")).toHaveLength(3);

    transcript.compact(2, "Earlier: a file was read.", "pressure");

    const lines = readFileSync(transcript.file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(4);
    const last = JSON.parse(lines[3]) as Record<string, unknown>;
    expect(last.v).toBe(1);
    expect(last.kind).toBe("compaction");
    expect(last.upTo).toBe(2);
    expect(last.summary).toBe("Earlier: a file was read.");
    expect(last.note).toBe("pressure");

    const messages = transcript.messages();
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({
      role: "user",
      content: "<summary_of_earlier_work>\nEarlier: a file was read.\n</summary_of_earlier_work>",
    });
    expect(messages[1]).toEqual({ role: "user", content: "third" });
  });

  test("a line that is not JSON is ignored and the others are read", () => {
    const dir = sessionsDir();
    const transcript = openTranscript(dir, SESSION_ID);
    transcript.append({ role: "user", content: "before" });
    appendFileSync(transcript.file, "{torn write\n");
    transcript.append({ role: "assistant", content: "after" });

    expect(transcript.messages()).toEqual([
      { role: "user", content: "before" },
      { role: "assistant", content: "after" },
    ]);
  });

  test("a session id that is not a UUID is refused before the disk is touched", () => {
    const dir = sessionsDir();
    expect(() => openTranscript(dir, "../../etc")).toThrow();
    expect(existsSync(dir)).toBe(false);
  });

  test("firstUserText gives the first user content, null before one", () => {
    const dir = sessionsDir();
    const transcript = openTranscript(dir, SESSION_ID);
    transcript.append({ role: "assistant", content: "ready" });
    expect(transcript.firstUserText()).toBeNull();

    transcript.append({ role: "user", content: "do the thing" });
    transcript.append({ role: "user", content: "and again" });
    expect(transcript.firstUserText()).toBe("do the thing");
  });
});
