import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type GlancePayload } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

/** An agent that answers at once: the orders of these tests start nothing real. Runnable unattended, so the tasks of these tests may pick it. */
class QuietAdapter implements AgentAdapter {
  public agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: "native-1", outputText: "Done", summary: "Done" }),
    };
  }
}

interface Built {
  db: ThinnyDatabase;
  orch: ThinnyOrchestrator;
  handle: DaemonServerHandle;
}

let orchestrator: ThinnyOrchestrator | null = null;
let handle: DaemonServerHandle | null = null;
let uiDir = "";

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  if (uiDir) {
    rmSync(uiDir, { recursive: true, force: true });
    uiDir = "";
  }
});

/** A daemon on an empty database, its second ear closed, its console a single page. */
async function build(): Promise<Built> {
  const db = new ThinnyDatabase(":memory:");
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: {
      claude: new QuietAdapter("claude"),
      zcode: new QuietAdapter("zcode"),
      hermes: new QuietAdapter("hermes"),
    },
  });
  await orchestrator.init();
  uiDir = mkdtempSync(join(tmpdir(), "thinny-glance-ui-"));
  writeFileSync(join(uiDir, "index.html"), "<!doctype html><title>console marker</title>");
  handle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    computerUseSocket: false,
    remoteHostname: "127.0.0.1",
    uiDir,
    orchestrator,
  });
  return { db, orch: orchestrator, handle };
}

/** A record the glance reads, written straight in the base with the moments the test fixes. */
function seedSession(db: ThinnyDatabase, overrides: {
  id?: string;
  title: string;
  status: "running" | "waiting_approval" | "error" | "completed";
  updatedAt: string;
  closedAt?: string | null;
}): string {
  const record = db.createSession({
    id: overrides.id,
    projectId: null,
    projectName: "ThinnyTT",
    agentType: "claude",
    cwd: "/tmp/glance",
    title: overrides.title,
    status: overrides.status,
    updatedAt: overrides.updatedAt,
    closedAt: overrides.closedAt ?? null,
  });
  return record.id;
}

const BANNED_KEYS = ["messages", "summary", "lastSummary", "transcript", "content", "prompt"];

/** Every key of the answer, the nested ones included, in the order the walk meets them. */
function keyNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keyNames);
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => [key, ...keyNames(item)]);
  }
  return [];
}

/** Writes down every call to a method of an instance, and answers as the method did. */
function spyOn(instance: object, name: string, calls: string[]): void {
  const owner = instance as unknown as Record<string, unknown>;
  const original = owner[name] as (...args: unknown[]) => unknown;
  owner[name] = (...args: unknown[]) => {
    calls.push(name);
    return original.apply(instance, args);
  };
}

describe("the glance of the daemon", () => {
  test("counts the work at hand, names the last session that ended and the task that runs next", async () => {
    const { db, orch } = await build();
    const running = seedSession(db, { id: "s-run", title: "At work", status: "running", updatedAt: "2026-12-25T12:00:00.000Z" });
    seedSession(db, { id: "s-err", title: "Broken", status: "error", updatedAt: "2026-12-25T10:30:00.000Z" });
    seedSession(db, { id: "s-old", title: "Old and done", status: "completed", updatedAt: "2026-12-25T09:00:00.000Z" });
    seedSession(db, {
      id: "s-closed",
      title: "Closed and done",
      status: "completed",
      updatedAt: "2026-12-25T13:00:00.000Z",
      closedAt: "2026-12-25T13:05:00.000Z",
    });
    db.createApproval({ sessionId: running, agentType: "claude", toolName: "Bash", description: "run the tests", payloadJson: "{}" });
    const settled = db.createApproval({ sessionId: running, agentType: "claude", toolName: "Write", description: "write a file", payloadJson: "{}" });
    db.resolveApproval(settled.id, "allowed");

    orch.schedules.create({ title: "Later", prompt: "Later task", agentType: "claude", timing: { kind: "once", at: "2099-06-01T08:00:00Z" } });
    const early = orch.schedules.create({ title: "Sooner", prompt: "Sooner task", agentType: "claude", timing: { kind: "once", at: "2099-01-01T08:00:00Z" } });
    const retired = orch.schedules.create({ title: "Retired", prompt: "Retired task", agentType: "claude", timing: { kind: "once", at: "2098-12-31T08:00:00Z" } });
    orch.schedules.update(retired.id, { enabled: false });

    const glance = orch.getGlance();
    expect(glance.running).toEqual([
      { id: running, title: "At work", agent: "claude", projectName: "ThinnyTT", since: "2026-12-25T12:00:00.000Z" },
    ]);
    expect(glance.waiting).toBe(1);
    expect(glance.failed).toBe(1);
    expect(glance.last).toEqual({
      id: "s-closed",
      title: "Closed and done",
      agent: "claude",
      state: "completed",
      at: "2026-12-25T13:00:00.000Z",
    });
    expect(glance.nextRun).toEqual({ id: early.id, title: "Sooner", at: "2099-01-01T08:00:00.000Z" });

    // The narrow reads hold on their own: one row each, never a list filtered afterwards.
    expect(db.countPendingApprovals()).toBe(1);
    expect(db.nextEnabledSchedule()?.id).toBe(early.id);
    expect(db.lastFinishedMainSession()?.id).toBe("s-closed");
  });

  test("answers the route with the glance, and its JSON holds no banned key", async () => {
    const { db, orch, handle } = await build();
    seedSession(db, { id: "s-run", title: "At work", status: "running", updatedAt: "2026-12-25T12:00:00.000Z" });
    const owner = { Authorization: `Bearer ${handle.token}` };

    expect((await fetch(`${handle.baseUrl}/api/glance`)).status).toBe(401);
    const response = await fetch(`${handle.baseUrl}/api/glance`, { headers: owner });
    expect(response.status).toBe(200);
    const body = await response.json() as GlancePayload;
    // The answer is the glance itself, the six keys and no other.
    expect(Object.keys(body)).toEqual(["generatedAt", "running", "waiting", "failed", "last", "nextRun"]);
    expect(body).toEqual({ ...orch.getGlance(), generatedAt: body.generatedAt });
    const keys = keyNames(body);
    for (const banned of BANNED_KEYS) expect(keys).not.toContain(banned);
  });

  test("opens no table of messages and never builds the snapshot", async () => {
    const { db, orch } = await build();
    seedSession(db, { id: "s-run", title: "At work", status: "running", updatedAt: "2026-12-25T12:00:00.000Z" });
    seedSession(db, { id: "s-done", title: "Done", status: "completed", updatedAt: "2026-12-25T09:00:00.000Z" });
    orch.schedules.create({ title: "Sooner", prompt: "Sooner task", agentType: "claude", timing: { kind: "once", at: "2099-01-01T08:00:00Z" } });

    const calls: string[] = [];
    spyOn(db, "listAssistantMessages", calls);
    spyOn(db, "listAssistantMessagesInRange", calls);
    spyOn(db, "listMessages", calls);
    spyOn(db, "listLastMessages", calls);
    spyOn(db, "lastAssistantAnswer", calls);
    spyOn(db, "lastUserOrder", calls);
    spyOn(orch, "getSnapshot", calls);

    const glance = orch.getGlance();
    expect(glance.running.map((item) => item.id)).toEqual(["s-run"]);
    expect(calls).toEqual([]);
  });
});
