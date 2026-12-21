import { afterEach, describe, expect, test } from "bun:test";
import type { ServerEvent, SessionRecord, SubagentSummary } from "@thinnytt/shared";
import type { ImportedMessage } from "../src/adapters/types";
import { startQuietServer, type QuietServer } from "./support/quietServer";

// Dates built from the clock, so no test leaves a window of hours behind it.
const NOW = Date.now();
const at = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString();

describe("the routes of the subagents", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  /** A family in the base: a mother ThinnyTT holds, and two subagents its reading brings under it. */
  const makeFamily = async (): Promise<{ mother: SessionRecord; first: SessionRecord; second: SessionRecord }> => {
    server = await startQuietServer();
    const db = server.db;
    const mother = db.createSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-m",
      cwd: "/tmp/delta",
      title: "The mother",
      origin: "discovered",
    });
    const child = (
      nativeId: string,
      more: { subagentType?: string; subagentTask?: string } = {},
    ): SessionRecord =>
      db.upsertDiscoveredSession({
        projectId: null,
        projectName: "delta",
        agentType: "claude",
        nativeSessionId: nativeId,
        cwd: "/tmp/delta",
        title: `Child ${nativeId}`,
        status: "idle",
        lastSummary: "",
        createdAt: at(-10_000),
        updatedAt: at(-9_000),
        archivedAt: null,
        child: true,
        parentNativeId: "native-m",
        ...more,
      });
    const first = child("native-c1", { subagentType: "Explore", subagentTask: "Find where the bug hides" });
    const second = child("native-c2", { subagentType: "general-purpose", subagentTask: "Draft the fix" });
    db.linkSubagents();
    return { mother, first, second };
  };

  test("the detail of a mother lists its subagents and keeps no parent", async () => {
    const { mother, first, second } = await makeFamily();

    const res = await server!.call("GET", `/api/sessions/${mother.id}`);
    expect(res.status).toBe(200);
    const detail = (await res.json()) as { subagents: SubagentSummary[]; parent: { id: string; title: string } | null };

    expect(detail.subagents.map((child) => child.id)).toEqual([first.id, second.id]);
    expect(detail.subagents[0]).toMatchObject({
      title: "Child native-c1",
      status: "idle",
      agentType: "claude",
      subagentType: "Explore",
      subagentTask: "Find where the bug hides",
      createdAt: at(-10_000),
      updatedAt: at(-9_000),
    });
    expect(detail.subagents[1]).toMatchObject({ subagentType: "general-purpose", subagentTask: "Draft the fix" });
    expect(detail.parent).toBeNull();
  });

  test("the detail of a mother says how many subagents she has", async () => {
    const { mother, first } = await makeFamily();

    const res = await server!.call("GET", `/api/sessions/${mother.id}`);
    expect(res.status).toBe(200);
    const detail = (await res.json()) as { session: SessionRecord; subagents: SubagentSummary[] };
    expect(detail.session.subagentCount).toBe(2);
    expect(detail.subagents).toHaveLength(2);

    const childRes = await server!.call("GET", `/api/sessions/${first.id}`);
    expect(((await childRes.json()) as { session: SessionRecord }).session.subagentCount).toBe(0);
  });

  test("the detail of a subagent names its mother, and an orphan answers none", async () => {
    const { mother, first } = await makeFamily();
    server!.db.upsertDiscoveredSession({
      projectId: null,
      projectName: "delta",
      agentType: "claude",
      nativeSessionId: "native-orphan",
      cwd: "/tmp/delta",
      title: "Child native-orphan",
      status: "idle",
      lastSummary: "",
      createdAt: at(-8_000),
      updatedAt: at(-7_000),
      archivedAt: null,
      child: true,
      parentNativeId: "native-ghost",
    });

    const childRes = await server!.call("GET", `/api/sessions/${first.id}`);
    expect(childRes.status).toBe(200);
    expect(((await childRes.json()) as { parent: { id: string; title: string } | null }).parent).toEqual({
      id: mother.id,
      title: "The mother",
    });

    const orphanRes = await server!.call("GET", `/api/sessions/${server!.db.getSessionByNativeId("claude", "native-orphan")!.id}`);
    expect(((await orphanRes.json()) as { parent: { id: string; title: string } | null }).parent).toBeNull();
  });

  test("the list hides the subagents and shows them when asked", async () => {
    const { mother, first, second } = await makeFamily();

    const hidden = (await (await server!.call("GET", "/api/sessions")).json()) as { sessions: SessionRecord[] };
    expect(hidden.sessions.map((session) => session.id)).toEqual([mother.id]);

    const shown = (await (await server!.call("GET", "/api/sessions?subagents=show")).json()) as { sessions: SessionRecord[] };
    expect(shown.sessions.map((session) => session.id).sort()).toEqual([mother.id, first.id, second.id].sort());

    // The value "show" alone changes the default: anything else hides.
    const odd = (await (await server!.call("GET", "/api/sessions?subagents=yes")).json()) as { sessions: SessionRecord[] };
    expect(odd.sessions.map((session) => session.id)).toEqual([mother.id]);
  });

  test("the card of a spawn carries the session it launched", async () => {
    const { mother, first } = await makeFamily();
    const call = (toolCallId: string, childNativeId?: string): ImportedMessage => ({
      role: "tool",
      kind: "tool_call",
      content: "Tool: Agent",
      toolName: "Agent",
      toolInput: "Brief the builder",
      toolStatus: "running",
      toolCallId,
      createdAt: at(-3_000),
      ...(childNativeId ? { childNativeId } : {}),
    });
    server!.db.seedMessagesIfEmpty(mother.id, [call("call-1", "native-c1"), call("call-2", "native-nowhere"), call("call-3")]);

    const detail = (await (await server!.call("GET", `/api/sessions/${mother.id}`)).json()) as {
      messages: Array<{ toolCallId?: string | null; childSessionId?: string | null }>;
    };
    const byCall = new Map(detail.messages.map((message) => [message.toolCallId, message]));

    // The known native id names the child ThinnyTT holds; an unknown one answers null.
    expect(byCall.get("call-1")?.childSessionId).toBe(first.id);
    expect(byCall.get("call-2")?.childSessionId).toBeNull();
    expect(byCall.get("call-3")?.childSessionId).toBeUndefined();
  });

  test("deleting a mother announces the whole family", async () => {
    const { mother, first, second } = await makeFamily();
    const events: ServerEvent[] = [];
    server!.orchestrator.onEvent((event) => events.push(event));

    const res = await server!.call("DELETE", `/api/sessions/${mother.id}`);
    expect(res.status).toBe(200);

    // One session.deleted by member removed: the mother alone is not enough.
    const deleted = events
      .filter((event) => event.type === "session.deleted")
      .map((event) => (event.payload as { id: string }).id)
      .sort();
    expect(deleted).toEqual([mother.id, first.id, second.id].sort());
    expect(server!.db.getSession(mother.id)).toBeNull();
    expect(server!.db.getSession(first.id)).toBeNull();
    expect(server!.db.getSession(second.id)).toBeNull();
  });

  test("the search finds a subagent and says it is one", async () => {
    const { first } = await makeFamily();
    server!.db.addMessage({ sessionId: first.id, role: "user", content: "The quokka operation hides in this line of the child." });

    const res = await server!.call("GET", "/api/search?q=quokka");
    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: Array<{ sessionId: string; parentNativeId?: string | null }> };

    const found = results.find((result) => result.sessionId === first.id);
    expect(found).toBeDefined();
    expect(found!.parentNativeId).toBe("native-m");
  });
});
