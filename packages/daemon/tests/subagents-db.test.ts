import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSubagent } from "@thinnytt/shared";
import type { SessionRecord } from "@thinnytt/shared";
import type { ImportedMessage } from "../src/adapters/types";
import type { UpsertDiscoveredSessionInput } from "../src/db";
import { ThinnyDatabase } from "../src/db";

// Dates built from the clock, so no test leaves a window of hours behind it.
const NOW = Date.now();
const at = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString();

describe("the link of a subagent to its mother, in the base", () => {
  const dirs: string[] = [];
  const bases: ThinnyDatabase[] = [];
  afterEach(() => {
    for (const db of bases.splice(0)) db.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A base of its own in a temp folder, closed and removed after the test. */
  const makeDb = (): ThinnyDatabase => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-subagents-"));
    dirs.push(dir);
    const db = new ThinnyDatabase(join(dir, "thinny.db"));
    bases.push(db);
    return db;
  };

  /** The mother, as ThinnyTT runs it: a session of its own, with the native id its agent gave it. */
  const makeMother = (db: ThinnyDatabase): SessionRecord =>
    db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-m",
      cwd: "/tmp/delta",
      title: "The mother",
      origin: "managed",
    });

  /** A subagent as the reading of an agent brings it, under the mother named by its native id. */
  const makeChild = (
    db: ThinnyDatabase,
    nativeSessionId: string,
    more: Partial<UpsertDiscoveredSessionInput> = {},
  ): SessionRecord =>
    db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId,
      cwd: "/tmp/delta",
      title: `Child ${nativeSessionId}`,
      status: "idle",
      lastSummary: "",
      createdAt: at(-10_000),
      updatedAt: at(-10_000),
      archivedAt: null,
      child: true,
      ...more,
    });

  test("a subagent is told by its parent in the store of its agent", () => {
    expect(isSubagent({ parentNativeId: "m1" })).toBe(true);
    expect(isSubagent({ parentNativeId: null })).toBe(false);
    expect(isSubagent({})).toBe(false);
  });

  test("listSessions answers the main sessions alone, and the subagents when asked", () => {
    const db = makeDb();
    const mother = makeMother(db);
    makeChild(db, "native-c1", { parentNativeId: "native-m" });
    makeChild(db, "native-c2", { parentNativeId: "native-m" });

    expect(db.listSessions().map((session) => session.id)).toEqual([mother.id]);

    const shown = db.listSessions({ subagents: "show" }).map((session) => session.id);
    expect(shown).toHaveLength(3);
    expect(shown).toContain(mother.id);
    expect(shown).toContain(db.getSessionByNativeId("claude", "native-c1")!.id);
    expect(shown).toContain(db.getSessionByNativeId("claude", "native-c2")!.id);

    expect(db.listSessions({ activeOnly: true }).map((session) => session.id)).toEqual([mother.id]);
  });

  test("a main session carries the count of its subagents", () => {
    const db = makeDb();
    const mother = makeMother(db);
    makeChild(db, "native-c1", { parentNativeId: "native-m" });
    makeChild(db, "native-c2", { parentNativeId: "native-m" });
    expect(db.linkSubagents()).toEqual([mother.id]);

    const byNative = new Map(
      db.listSessions({ subagents: "show" }).map((session) => [session.nativeSessionId, session]),
    );
    expect(byNative.get("native-m")?.subagentCount).toBe(2);
    expect(byNative.get("native-c1")?.subagentCount).toBe(0);
    expect(byNative.get("native-c2")?.subagentCount).toBe(0);

    const lone = db.createSession({ projectId: null, projectName: "delta", agentType: "claude", cwd: "/tmp/delta", title: "Alone" });
    expect(db.listSessions().find((session) => session.id === lone.id)?.subagentCount).toBe(0);
  });

  test("a session read alone says how many subagents it has", () => {
    const db = makeDb();
    const mother = makeMother(db);
    makeChild(db, "native-c1", { parentNativeId: "native-m" });
    makeChild(db, "native-c2", { parentNativeId: "native-m" });
    db.linkSubagents();

    expect(db.getSession(mother.id)?.subagentCount).toBe(2);
    expect(db.getSessionByNativeId("claude", "native-m")?.subagentCount).toBe(2);
    const lone = db.createSession({ projectId: null, projectName: "delta", agentType: "claude", cwd: "/tmp/delta", title: "Alone" });
    expect(db.getSession(lone.id)?.subagentCount).toBe(0);

    db.deleteSession(db.getSessionByNativeId("claude", "native-c1")!.id);
    expect(db.getSession(mother.id)?.subagentCount).toBe(1);
  });

  test("a second link writes nothing and answers no mother", () => {
    const db = makeDb();
    const mother = makeMother(db);
    makeChild(db, "native-c1", { parentNativeId: "native-m" });
    makeChild(db, "native-c2", { parentNativeId: "native-m" });
    expect(db.linkSubagents()).toEqual([mother.id]);
    expect(db.linkSubagents()).toEqual([]);
    expect(db.getSession(mother.id)?.subagentCount).toBe(2);
  });

  test("an upsert that relinks a child names its mother once", () => {
    const db = makeDb();
    const mother = makeMother(db);
    // The child stands first, its mother unknown: the link stays null.
    makeChild(db, "native-c1", { parentNativeId: "native-m" });
    expect(db.getSessionByNativeId("claude", "native-c1")?.parentSessionId).toBeNull();

    // The reading brings the child again, its mother now in the base: the write of the upsert
    // links it itself, and the mother it linked is remembered.
    makeChild(db, "native-c1", { parentNativeId: "native-m", updatedAt: at(-9_000) });
    expect(db.getSessionByNativeId("claude", "native-c1")?.parentSessionId).toBe(mother.id);
    expect(db.takeRelinkedMothers()).toEqual([mother.id]);
    expect(db.takeRelinkedMothers()).toEqual([]);

    // A reading that leaves the link as it was names no mother again.
    makeChild(db, "native-c1", { parentNativeId: "native-m", updatedAt: at(-8_000) });
    expect(db.takeRelinkedMothers()).toEqual([]);
  });

  test("a subagent is linked to its mother once the mother is known", () => {
    const db = makeDb();
    makeChild(db, "native-c1", { parentNativeId: "native-m" });
    expect(db.getSessionByNativeId("claude", "native-c1")?.parentSessionId).toBeNull();

    const mother = db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-m",
      cwd: "/tmp/delta",
      title: "The mother",
      status: "idle",
      lastSummary: "",
      createdAt: at(-5_000),
      updatedAt: at(-5_000),
      archivedAt: null,
    });

    expect(db.linkSubagents()).toEqual([mother.id]);
    expect(db.getSessionByNativeId("claude", "native-c1")?.parentSessionId).toBe(mother.id);
  });

  test("the columns of a subagent are written once and kept after", () => {
    const db = makeDb();
    db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-c1",
      cwd: "/tmp/delta",
      title: "Child native-c1",
      status: "idle",
      lastSummary: "",
      createdAt: at(-10_000),
      updatedAt: at(-10_000),
      archivedAt: null,
      child: true,
      parentNativeId: "native-m",
      subagentType: "Explore",
      subagentTask: "Find where the bug hides",
    });
    // The reading that follows says nothing more of the parent, nor of the type and the task.
    db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-c1",
      cwd: "/tmp/delta",
      title: "Child native-c1",
      status: "idle",
      lastSummary: "",
      createdAt: at(-10_000),
      updatedAt: at(0),
      archivedAt: null,
      child: true,
    });

    const child = db.getSessionByNativeId("claude", "native-c1")!;
    expect(child.parentNativeId).toBe("native-m");
    expect(child.subagentType).toBe("Explore");
    expect(child.subagentTask).toBe("Find where the bug hides");
  });

  test("listSessionsToTitle leaves a subagent alone", () => {
    const db = makeDb();
    const main = db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-m",
      cwd: "/tmp/delta",
      title: "A main session without a title",
      origin: "discovered",
    });
    makeChild(db, "native-c1", { parentNativeId: "native-m", titleSource: "placeholder", updatedAt: at(-9_000), createdAt: at(-9_000) });

    const waiting = db.listSessionsToTitle(at(-60_000));
    expect(waiting.map((session) => session.id)).toEqual([main.id]);
  });

  test("deleting a mother deletes its subagents and keeps their costs", () => {
    const db = makeDb();
    const mother = makeMother(db);
    const child = db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-c",
      cwd: "/tmp/delta",
      title: "The child",
      origin: "managed",
      parentSessionId: mother.id,
    });
    db.addTurnUsage(mother.id, { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.5, model: "glm", createdAt: at(-5_000) });
    db.addTurnUsage(child.id, { inputTokens: 20, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.25, model: "glm", createdAt: at(-4_000) });

    const removed = db.deleteSession(mother.id);
    expect([...removed].sort()).toEqual([mother.id, child.id].sort());

    expect(db.getSession(mother.id)).toBeNull();
    expect(db.getSession(child.id)).toBeNull();

    const kept = db.listTurnUsageWithSessions(at(-60_000), at(60_000));
    expect(kept).toHaveLength(2);
    const byCost = new Map(kept.map((row) => [row.costUsd, row]));
    // The same bookkeeping for each member of the family: the row of usage stays, without its session, under its name.
    expect(byCost.get(0.5)).toMatchObject({ sessionId: null, sessionTitle: "The mother", sessionStatus: "deleted" });
    expect(byCost.get(0.25)).toMatchObject({ sessionId: null, sessionTitle: "The child", sessionStatus: "deleted" });

    expect(db.getSessionByNativeId("claude", "native-m")).toBeNull();
    expect(db.getSessionByNativeId("claude", "native-c")).toBeNull();
    expect(db.isSessionTombstoned("claude", "native-m")).toBe(true);
    expect(db.isSessionTombstoned("claude", "native-c")).toBe(true);
  });

  test("a child of a child goes with the family", () => {
    const db = makeDb();
    const mother = makeMother(db);
    const child = db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-c",
      cwd: "/tmp/delta",
      title: "The child",
      origin: "managed",
      parentSessionId: mother.id,
    });
    const grandchild = db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-g",
      cwd: "/tmp/delta",
      title: "The grandchild",
      origin: "managed",
      parentSessionId: child.id,
    });

    const removed = db.deleteSession(mother.id);
    expect([...removed].sort()).toEqual([mother.id, child.id, grandchild.id].sort());
    expect(db.getSession(grandchild.id)).toBeNull();
  });

  test("listSessionChildren gives the children of a session alone, the oldest first", () => {
    const db = makeDb();
    const mother = makeMother(db);
    const first = db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-c1",
      cwd: "/tmp/delta",
      title: "The first child",
      origin: "managed",
      parentSessionId: mother.id,
      createdAt: at(-20_000),
      updatedAt: at(-20_000),
    });
    const second = db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-c2",
      cwd: "/tmp/delta",
      title: "The second child",
      origin: "managed",
      parentSessionId: mother.id,
      createdAt: at(-10_000),
      updatedAt: at(-10_000),
    });
    db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-g",
      cwd: "/tmp/delta",
      title: "The grandchild",
      origin: "managed",
      parentSessionId: first.id,
    });

    const children = db.listSessionChildren(mother.id);
    expect(children.map((child) => child.id)).toEqual([first.id, second.id]);
    expect(children[0]).toMatchObject({
      title: "The first child",
      status: "idle",
      agentType: "claude",
      subagentType: null,
      subagentTask: null,
      costUsd: 0,
      lastTurnMs: null,
      lastSummary: "",
    });
    expect(db.listSessionChildren(first.id).map((child) => child.title)).toEqual(["The grandchild"]);
  });

  test("a flag of the schema is written once", () => {
    const db = makeDb();
    expect(db.hasSchemaFlag("subagents_backfilled")).toBe(false);
    db.setSchemaFlag("subagents_backfilled");
    db.setSchemaFlag("subagents_backfilled");
    expect(db.hasSchemaFlag("subagents_backfilled")).toBe(true);
  });

  test("a null parent clears the link too", () => {
    const db = makeDb();
    makeMother(db);
    makeChild(db, "native-c1", { parentNativeId: "native-m" });
    expect(db.setSessionParents("claude", [["native-c1", "native-m"]])).toEqual([
      db.getSessionByNativeId("claude", "native-m")!.id,
    ]);
    expect(db.getSessionByNativeId("claude", "native-c1")?.parentSessionId).toBe(
      db.getSessionByNativeId("claude", "native-m")!.id,
    );

    // The agent says the child has no parent any more: no stale link stays behind.
    db.setSessionParents("claude", [["native-c1", null]]);
    const child = db.getSessionByNativeId("claude", "native-c1")!;
    expect(child.parentNativeId).toBeNull();
    expect(child.parentSessionId).toBeNull();
    // It reads main again: the lists answer it.
    expect(db.listSessions().some((session) => session.id === child.id)).toBe(true);
  });

  test("the columns are tolerated the next time", () => {
    const db = makeDb();
    makeMother(db);
    const path = db.dbPath;
    db.close();
    expect(() => new ThinnyDatabase(path)).not.toThrow();
  });

  test("the base says what it holds of the subagents of an agent", () => {
    const db = makeDb();
    db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "zcode",
      nativeSessionId: "z-m1",
      cwd: "/tmp/delta",
      title: "The mother",
      status: "idle",
      lastSummary: "",
      createdAt: at(-10_000),
      updatedAt: at(-10_000),
      archivedAt: null,
    });
    db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "zcode",
      nativeSessionId: "z-c1",
      cwd: "/tmp/delta",
      title: "Find the bug",
      status: "idle",
      lastSummary: "",
      createdAt: at(-10_000),
      updatedAt: at(-10_000),
      archivedAt: null,
      child: true,
      parentNativeId: "z-m1",
      subagentType: "Explore",
      subagentTask: "Find the bug",
    });
    db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "zcode",
      nativeSessionId: "z-c2",
      cwd: "/tmp/delta",
      title: "Child z-c2",
      status: "idle",
      lastSummary: "",
      createdAt: at(-10_000),
      updatedAt: at(-10_000),
      archivedAt: null,
      child: true,
      parentNativeId: "z-m1",
    });
    db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "c-c1",
      cwd: "/tmp/delta",
      title: "Another agent",
      status: "idle",
      lastSummary: "",
      createdAt: at(-10_000),
      updatedAt: at(-10_000),
      archivedAt: null,
      child: true,
      parentNativeId: "c-m1",
      subagentType: "general-purpose",
      subagentTask: "Another agent",
    });

    const known = db.knownSubagents("zcode");
    expect(known.tasks.size).toBe(1);
    expect(known.tasks.get("z-c1")).toEqual({ type: "Explore", task: "Find the bug" });
    // No main session in it, and nothing of another agent.
    expect(known.tasks.has("z-m1")).toBe(false);
    expect(known.tasks.has("c-c1")).toBe(false);
    expect(known.readVersions.size).toBe(0);
  });

  test("a reading of a mother is remembered at its version, and replaced by the next", () => {
    const db = makeDb();
    db.recordSubagentReads("zcode", [["m1", "v1"]]);
    expect(db.knownSubagents("zcode").readVersions.get("m1")).toBe("v1");

    db.recordSubagentReads("zcode", [["m1", "v2"]]);
    expect(db.knownSubagents("zcode").readVersions.get("m1")).toBe("v2");

    // An empty reading writes nothing: what was remembered stands.
    db.recordSubagentReads("zcode", []);
    expect(db.knownSubagents("zcode").readVersions.get("m1")).toBe("v2");
    expect(db.knownSubagents("claude").readVersions.size).toBe(0);
  });

  test("the table of the reads is tolerated the next time", () => {
    const db = makeDb();
    db.recordSubagentReads("zcode", [["m1", "v1"]]);
    const path = db.dbPath;
    db.close();
    expect(() => new ThinnyDatabase(path)).not.toThrow();
  });

  /** The call of a transcript that launches a subagent, before and after it names the child. */
  const launchingCall = (more: Partial<ImportedMessage> = {}): ImportedMessage => ({
    role: "tool",
    kind: "tool_call",
    content: "Tool: Agent",
    toolName: "Agent",
    toolInput: "Brief the builder",
    toolStatus: "running",
    toolCallId: "call-1",
    createdAt: at(-3_000),
    ...more,
  });

  test("an imported call that names the subagent it launched is written again", () => {
    const db = makeDb();
    const child = makeChild(db, "native-c9");
    db.seedMessagesIfEmpty(child.id, [launchingCall()]);

    // The reading that follows names the child the call launched: the entry says more, so it is another row.
    db.refreshImportedMessages(child.id, [launchingCall({ childNativeId: "native-g" })]);

    const stored = db.listMessages(child.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ kind: "tool_call", toolCallId: "call-1", childNativeId: "native-g" });
  });
});
