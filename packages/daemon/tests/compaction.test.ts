import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ServerEvent } from "@thinnytt/shared";
import { ClaudeAdapter } from "../src/adapters/claude";
import {
  bridgeCompactionReport,
  CLAUDE_COMPACT_PCT_VAR,
  claudeCompactionReport,
  compactionDue,
  compactionNote,
  compactEnv,
  type AgentAdapter,
  type CompactionReport,
  type ContextGauge,
  type StartTurnOptions,
  type TurnHandle,
  type TurnMessageEvent,
  type TurnResult,
} from "../src/adapters/types";
import { ZCodeAdapter } from "../src/adapters/zcode";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

const tempDirs: string[] = [];
let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Waits until something happened, and says what never did. */
async function until(condition: () => boolean, what: string, limitMs = 5000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Waited for ${what}, and it did not come.`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A bridge that stands in for the one of ZCode. An order tells it what to say of the context:
 * `U120000/S200000` is a context of 120,000 tokens in a window of 200,000, `P30000` what it holds
 * after a compaction. `/SLOW` makes the compaction last, `/REFUSE` makes the agent refuse it.
 * The answer of a turn carries the moment its bridge started, to see whether a turn waited.
 */
const MOCK_BRIDGE = `
const decoder = new TextDecoder();
let buffer = "";
let last = null;
const STARTED = Date.now();

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

function update(sessionId, update) {
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
}

function numbers(text) {
  const read = (letter) => {
    const found = text.match(new RegExp(letter + "(\\\\d+)"));
    return found ? Number(found[1]) : null;
  };
  return {
    used: read("U"),
    size: read("S") ?? 200000,
    post: read("P") ?? 30000,
    slow: text.includes("/SLOW"),
    refuse: text.includes("/REFUSE"),
  };
}

process.stdin.on("data", (chunk) => {
  buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk);
  let nl = buffer.indexOf("\\n");
  while (nl !== -1) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (line) handleLine(line);
    nl = buffer.indexOf("\\n");
  }
});

function handleLine(line) {
  const msg = JSON.parse(line);
  const method = msg.method;
  const reply = (result) => send({ jsonrpc: "2.0", id: msg.id, result });
  if (method === "initialize") {
    reply({ protocolVersion: 1, agentInfo: { name: "mock-bridge", version: "1.0.0" } });
    return;
  }
  if (method === "session/new") {
    reply({ sessionId: "zc-sess-7" });
    return;
  }
  if (method === "session/load") {
    reply({ sessionId: msg.params.sessionId });
    return;
  }
  const sessionId = msg.params.sessionId;
  if (method === "session/prompt") {
    const text = msg.params.prompt[0].text;
    last = numbers(text);
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "bridge started " + STARTED + " | " },
    });
    update(sessionId, { sessionUpdate: "usage_update", used: last.used, size: last.size });
    reply({ stopReason: "end_turn" });
    return;
  }
  if (method === "session/compact") {
    // The words of a compaction are the summary it writes of the session, never an answer.
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Summary the compaction writes | " },
    });
    if (last.refuse) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "compact refused by the agent" } });
      return;
    }
    setTimeout(() => {
      update(sessionId, { sessionUpdate: "usage_update", used: last.post, size: last.size });
      reply({ __lockTimeout: false, __compactFailed: false, __alreadyRunning: false, __preUsed: last.used, __postUsed: last.post });
    }, last.slow ? 700 : 200);
  }
}
`;

function createMockBridge(): string {
  const scriptPath = join(tempDir("thinny-compact-bridge-"), "mock-bridge.ts");
  writeFileSync(scriptPath, MOCK_BRIDGE, "utf8");
  return scriptPath;
}

/** The adapter of ZCode driven through the bridge that stands in, and nothing real. */
function zcodeThrough(bridge: string): ZCodeAdapter {
  return new ZCodeAdapter({
    getAcpServerBin: () => bridge,
    getNodeBinary: () => process.execPath,
    getZCodeScript: () => bridge,
  });
}

/** What a turn told the daemon, kept whole for the test to read. */
function watch() {
  const seen = {
    deltas: [] as string[],
    messages: [] as TurnMessageEvent[],
    gauges: [] as ContextGauge[],
    compacted: [] as CompactionReport[],
    compactedAt: null as number | null,
  };
  const callbacks: StartTurnOptions["callbacks"] = {
    onDelta: (delta) => {
      seen.deltas.push(delta);
    },
    onMessage: (msg) => {
      seen.messages.push(msg);
    },
    onContextUsage: (gauge) => {
      seen.gauges.push(gauge);
    },
    onCompacted: (report) => {
      seen.compacted.push(report);
      seen.compactedAt = Date.now();
    },
  };
  return { seen, callbacks };
}

function order(dir: string, prompt: string, nativeSessionId: string | null, autoCompactPercent: number | null | undefined, callbacks: StartTurnOptions["callbacks"]): StartTurnOptions {
  return { sessionId: "s-local", nativeSessionId, cwd: dir, prompt, autoCompactPercent, callbacks };
}

describe("the rules of the compaction of a context", () => {
  test("give Claude Code its line only when one is set", () => {
    expect(compactEnv(50)).toEqual({ [CLAUDE_COMPACT_PCT_VAR]: "50" });
    expect(compactEnv(0)).toEqual({});
    expect(compactEnv(null)).toEqual({});
    expect(compactEnv(undefined)).toEqual({});
  });

  test("a context is taken at the line, and not again right after a compaction", () => {
    const due = (used: number, percent: number | null | undefined, last?: { after: number; threshold: number }) =>
      compactionDue({ used, size: 200000, percent, last });
    expect(due(99999, 50)).toBe(false);
    expect(due(100000, 50)).toBe(true);
    expect(due(190000, 0)).toBe(false);
    expect(due(190000, null)).toBe(false);
    expect(due(190000, undefined)).toBe(false);
    // One that landed at 110,000 under a line of 100,000 is not taken again before 160,000.
    expect(due(150000, 50, { after: 110000, threshold: 100000 })).toBe(false);
    expect(due(160000, 50, { after: 110000, threshold: 100000 })).toBe(true);
    // The band belongs to the line it was recorded under.
    expect(due(120000, 50, { after: 110000, threshold: 80000 })).toBe(true);
  });

  test("read what each agent says of a compaction", () => {
    expect(
      claudeCompactionReport({
        type: "system",
        subtype: "compact_boundary",
        compactMetadata: { preTokens: 120000 },
      }),
    ).toEqual({ before: 120000, after: null, error: null });
    expect(claudeCompactionReport({ type: "system", subtype: "init", session_id: "c-1" })).toBeNull();
    expect(
      bridgeCompactionReport({ __lockTimeout: false, __compactFailed: true, __preUsed: 150000, __postUsed: 150000 }),
    ).toEqual({ before: 150000, after: 150000, error: "the agent reported a failed compaction" });
    expect(bridgeCompactionReport({ __lockTimeout: true, __compactFailed: false, __preUsed: 150000 })).toEqual({
      before: 150000,
      after: null,
      error: "the agent was still at it after 5 minutes",
    });
    expect(bridgeCompactionReport({ __lockTimeout: false, __compactFailed: false, __preUsed: 150000 })).toEqual({
      before: 150000,
      after: null,
      error: "the agent said nothing about the context",
    });
    expect(bridgeCompactionReport({ __lockTimeout: false, __compactFailed: false, __preUsed: 150000, __postUsed: 150000 })).toEqual({
      before: 150000,
      after: 150000,
      error: null,
    });
  });

  test("say in the transcript what a compaction did", () => {
    expect(compactionNote({ before: 120000, after: 30000, error: null })).toBe(
      "Context compacted: 120,000 tokens before, 30,000 tokens after.",
    );
    expect(compactionNote({ before: 150000, after: 150000, error: null })).toBe(
      "Context compacted, left at 150,000 tokens: nothing more to fold.",
    );
    expect(compactionNote({ before: 120000, after: null, error: null })).toBe(
      "Context compacted (120,000 tokens before).",
    );
    expect(compactionNote({ before: 120000, after: null, error: "the agent refused" })).toBe(
      "Context not compacted (120,000 tokens): the agent refused",
    );
    expect(compactionNote({ before: null, after: null, error: "no bridge" })).toBe("Context not compacted: no bridge");
  });
});

describe("the adapter of ZCode through its bridge", () => {
  test("compacts the context after a turn that passed the line, and the turn waits for none of it", async () => {
    const dir = tempDir("thinny-compact-zcode-");
    const adapter = zcodeThrough(createMockBridge());
    const first = watch();

    const result = await adapter.startOrContinueTurn(
      order(dir, "order U120000/S200000/P30000/SLOW", null, 50, first.callbacks),
    ).resultPromise;

    expect(result.ok).toBe(true);
    expect(result.nativeSessionId).toBe("zc-sess-7");
    expect(result.outputText).toContain("bridge started");
    // The turn is over while the compaction is still running.
    expect(first.seen.compacted).toEqual([]);
    await until(() => first.seen.compacted.length === 1, "the report of the compaction");
    expect(first.seen.compacted[0]).toEqual({ before: 120000, after: 30000, error: null });
    // What the bridge says during the compaction is the summary it writes, not an answer.
    expect(first.seen.deltas.join("")).not.toContain("Summary the compaction writes");
    expect(first.seen.gauges).toContainEqual({ used: 120000, size: 200000 });
  });

  test("leaves the context alone under the line, and when no rule is given", async () => {
    const dir = tempDir("thinny-compact-zcode-");
    const adapter = zcodeThrough(createMockBridge());
    const cases = [
      ["order U90000/S200000", 50],
      ["order U190000/S200000", 0],
      ["order U190000/S200000", undefined],
      ["order U190000/S200000", null],
    ] as const;
    for (const [prompt, percent] of cases) {
      const seen = watch();
      const result = await adapter.startOrContinueTurn(order(dir, prompt, null, percent, seen.callbacks)).resultPromise;
      expect(result.ok).toBe(true);
      // Longer than the bridge needs to answer a compaction it was never asked for.
      await pause(450);
      expect(seen.seen.compacted).toEqual([]);
    }
  });

  test("a next turn of the session waits for a compaction still running", async () => {
    const dir = tempDir("thinny-compact-zcode-");
    const adapter = zcodeThrough(createMockBridge());
    const first = watch();

    const firstTurn = await adapter.startOrContinueTurn(
      order(dir, "order U120000/S200000/P30000/SLOW", null, 50, first.callbacks),
    ).resultPromise;
    expect(firstTurn.ok).toBe(true);
    // Asked at once: the compaction of the first turn still has most of its time ahead.
    const second = watch();
    const secondTurn = await adapter.startOrContinueTurn(
      order(dir, "order U30000/S200000", firstTurn.nativeSessionId, 50, second.callbacks),
    ).resultPromise;

    expect(secondTurn.ok).toBe(true);
    expect(second.seen.messages.map((msg) => msg.content)).toContain(
      "Waiting for the compaction of the context started after the last turn.",
    );
    expect(first.seen.compacted).toHaveLength(1);
    const secondStartedAt = Number(secondTurn.outputText.match(/bridge started (\d+)/)?.[1]);
    // The second bridge opened once the compaction was over, give or take the time of a process start.
    expect(secondStartedAt).toBeGreaterThanOrEqual((first.seen.compactedAt ?? 0) - 300);
    await pause(350);
    expect(second.seen.compacted).toEqual([]);
  });

  test("does not take again a context that a compaction left as large", async () => {
    const dir = tempDir("thinny-compact-zcode-");
    const adapter = zcodeThrough(createMockBridge());

    const first = watch();
    await adapter.startOrContinueTurn(order(dir, "order U120000/S200000/P110000", null, 50, first.callbacks)).resultPromise;
    await until(() => first.seen.compacted.length === 1, "the first compaction");
    expect(first.seen.compacted[0]).toEqual({ before: 120000, after: 110000, error: null });

    // 115,000 is past the line of 100,000, and under half a line over where the compaction landed.
    const second = watch();
    await adapter.startOrContinueTurn(
      order(dir, "order U115000/S200000", "zc-sess-7", 50, second.callbacks),
    ).resultPromise;
    await pause(450);
    expect(second.seen.compacted).toEqual([]);

    const third = watch();
    await adapter.startOrContinueTurn(
      order(dir, "order U170000/S200000/P30000", "zc-sess-7", 50, third.callbacks),
    ).resultPromise;
    await until(() => third.seen.compacted.length === 1, "the second compaction");
    expect(third.seen.compacted[0]).toEqual({ before: 170000, after: 30000, error: null });
  });

  test("says it when the agent refuses the compaction", async () => {
    const dir = tempDir("thinny-compact-zcode-");
    const adapter = zcodeThrough(createMockBridge());
    const seen = watch();

    const result = await adapter.startOrContinueTurn(
      order(dir, "order U150000/S200000/REFUSE", null, 50, seen.callbacks),
    ).resultPromise;

    // The turn itself succeeded, whatever became of its context.
    expect(result.ok).toBe(true);
    await until(() => seen.seen.compacted.length === 1, "the report of the refusal");
    expect(seen.seen.compacted[0]).toEqual({
      before: null,
      after: null,
      error: "ACP RPC error (-32000): compact refused by the agent",
    });
  });
});

/** A binary that stands in for Claude Code: it says the line it was given, and that it compacted. */
function createFakeClaude(): string {
  const scriptPath = join(tempDir("thinny-compact-claude-"), "claude");
  writeFileSync(
    scriptPath,
    [
      "#!/bin/sh",
      "printf '%s\\n' '{\"type\":\"system\",\"subtype\":\"compact_boundary\",\"compactMetadata\":{\"preTokens\":120000,\"postTokens\":30000,\"trigger\":\"auto\"}}'",
      `printf '%s\\n' '{"type":"result","subtype":"success","result":"line='$${CLAUDE_COMPACT_PCT_VAR}'"}'`,
      "",
    ].join("\n"),
    "utf8",
  );
  chmodSync(scriptPath, 0o755);
  return scriptPath;
}

describe("the adapter of Claude Code", () => {
  // The daemon itself may run with the line of compaction in its environment (it gives one to the
  // agents it spawns): the fake Claude would read it instead of the one the turn hands over.
  const outerLine = process.env[CLAUDE_COMPACT_PCT_VAR];
  delete process.env[CLAUDE_COMPACT_PCT_VAR];
  afterEach(() => {
    if (outerLine === undefined) delete process.env[CLAUDE_COMPACT_PCT_VAR];
    else process.env[CLAUDE_COMPACT_PCT_VAR] = outerLine;
  });

  test("gives the line to the agent and keeps its word of a compaction", async () => {
    const adapter = new ClaudeAdapter({ getBinary: () => createFakeClaude() });
    const dir = tempDir("thinny-compact-claude-turn-");

    const seen = watch();
    const withLine = await adapter.startOrContinueTurn(
      order(dir, "hello", null, 50, seen.callbacks),
    ).resultPromise;
    expect(withLine.ok).toBe(true);
    expect(withLine.outputText).toBe("line=50");
    expect(seen.seen.compacted).toEqual([{ before: 120000, after: 30000, error: null }]);

    // No line: the rule of the agent stands, and it still says what it compacted.
    const without = watch();
    const noLine = await adapter.startOrContinueTurn(order(dir, "hello", null, 0, without.callbacks)).resultPromise;
    expect(noLine.ok).toBe(true);
    expect(noLine.outputText).toBe("line=");
    expect(without.seen.compacted).toEqual([{ before: 120000, after: 30000, error: null }]);
  });
});

/** An agent that ends its turn at once, then says it compacted the context: nothing real is launched. */
class NotingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  /** The line each turn was given. */
  public readonly percents: Array<number | null | undefined> = [];

  public constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/agent", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.percents.push(opts.autoCompactPercent);
    const resultPromise = (async (): Promise<TurnResult> => {
      // After the answer, as a compaction of the context really comes.
      setTimeout(() => opts.callbacks.onCompacted?.({ before: 120000, after: 30000, error: null }), 20);
      return { ok: true, nativeSessionId: "c-1", outputText: "Answer.", summary: "Answer." };
    })();
    return { handle: { cancel: async () => undefined }, resultPromise };
  }
}

describe("the compaction in the hands of the orchestrator", () => {
  test("gives each turn the line of the settings, and writes in the transcript what a compaction did", async () => {
    const db = new ThinnyDatabase(":memory:");
    const adapter = new NotingAdapter("claude");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: { claude: adapter } });
    await orchestrator.init();

    const notes: string[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "session.message" && ev.payload.role === "system" && ev.payload.content) {
        notes.push(ev.payload.content);
      }
    });

    const created = await orchestrator.createSession({ cwd: "/tmp/compact-demo", agentType: "claude", prompt: "Work" });
    expect((await created.turnPromise!).ok).toBe(true);
    await until(() => notes.includes("Context compacted: 120,000 tokens before, 30,000 tokens after."), "the note of the compaction");
    // The note is the last line of the transcript, once the answer is in.
    const transcript = db.listMessages(created.session.id);
    expect(transcript.at(-1)).toMatchObject({ role: "system", content: "Context compacted: 120,000 tokens before, 30,000 tokens after." });
    expect(adapter.percents).toEqual([50]);

    // Other notes come too (the specialist written for the order): the compaction ones are told apart.
    const compactionNotes = () => notes.filter((note) => note.startsWith("Context compacted")).length;

    db.updateSettings({ autoCompactPercent: 30 });
    const second = await orchestrator.createSession({ cwd: "/tmp/compact-demo", agentType: "claude", prompt: "Work again" });
    await second.turnPromise!;
    expect(adapter.percents).toEqual([50, 30]);
    // Every note is awaited: a timer left behind would land in another file, on a base that is closed.
    await until(() => compactionNotes() === 2, "the note of the second compaction");

    db.updateSettings({ autoCompactPercent: 0 });
    const third = await orchestrator.createSession({ cwd: "/tmp/compact-demo", agentType: "claude", prompt: "Work once more" });
    await third.turnPromise!;
    expect(adapter.percents).toEqual([50, 30, 0]);
    await until(() => compactionNotes() === 3, "the note of the third compaction");
  });
});
