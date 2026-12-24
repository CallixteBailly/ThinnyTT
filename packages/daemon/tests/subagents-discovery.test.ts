import { afterEach, describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ServerEvent, type SessionMessage, type SessionRecord } from "@thinnytt/shared";
import type {
  AgentAdapter,
  DiscoveredSession,
  DiscoveryRequest,
  StartTurnOptions,
  TurnHandle,
  TurnResult,
} from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

/**
 * An agent the test scripts: what its reading answers, and what it says of the parents of its
 * sessions. It stands for Codex as well: a run without an isolated home would otherwise read the
 * store of the owner.
 */
class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Asked for its sessions: these tests drive the walks of discovery. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, discovery: true };
  public items: DiscoveredSession[];
  /** The parent the store of the agent names for a session, by its native id. */
  public readonly parents = new Map<string, string | null>();
  /** How many times the daemon asked for the parents of the sessions it already holds. */
  public parentCalls = 0;
  /** When set, the ask of the parents fails, as a store absent or unreadable would. */
  public failParents = false;
  /** The ids of the re-read each reading was handed, one entry by reading. */
  public readonly refreshes: Array<readonly string[]> = [];
  /** The request each reading was handed, one entry by reading. */
  public readonly requests: DiscoveryRequest[] = [];

  constructor(agentType: AgentType, items: DiscoveredSession[] = []) {
    this.agentType = agentType;
    this.items = items;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/${this.agentType}`,
      acpAvailable: false,
      version: "1.0.0",
    };
  }

  public async discoverSessions(request?: DiscoveryRequest): Promise<DiscoveredSession[]> {
    this.requests.push(request ?? {});
    this.refreshes.push(request?.refreshIds ?? []);
    return this.items;
  }

  public async loadDiscoveredMessages(): Promise<Array<Omit<SessionMessage, "id" | "sessionId">>> {
    return [];
  }

  public async readSessionParents(nativeSessionIds: readonly string[]): Promise<Map<string, string | null>> {
    this.parentCalls += 1;
    if (this.failParents) throw new Error("store unreadable");
    const answer = new Map<string, string | null>();
    for (const id of nativeSessionIds) answer.set(id, this.parents.get(id) ?? null);
    return answer;
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    void opts;
    // No turn these tests drive: the handle answers nothing, as discovery never starts one.
    return {
      handle: { cancel: async () => undefined },
      resultPromise: new Promise<TurnResult>(() => undefined),
    };
  }
}

/** Ten minutes before the clock: a session found here is inside the window where the daemon keeps it open. */
const BASE_MS = () => Date.now() - 10 * 60 * 1000;

/** A session of the agent's reading: no folder of its own, so no project and no git call. */
function row(
  agentType: AgentType,
  nativeSessionId: string,
  overrides: Partial<DiscoveredSession> = {},
): DiscoveredSession {
  return {
    agentType,
    nativeSessionId,
    cwd: homedir(),
    title: `Session ${nativeSessionId}`,
    status: "completed",
    lastSummary: "Discovered",
    createdAt: new Date(BASE_MS() - 60 * 60 * 1000).toISOString(),
    updatedAt: new Date(BASE_MS()).toISOString(),
    archivedAt: null,
    ...overrides,
  };
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

describe("ThinnyOrchestrator reads the subagents of a group", () => {
  test("the reading hands the adapter what the base holds and remembers the versions it read", async () => {
    // The agent of ZCode notes the reading of a mother: the orchestrator must remember it.
    class NotingZcode extends ScriptedAdapter {
      public async discoverSessions(request?: DiscoveryRequest): Promise<DiscoveredSession[]> {
        const items = await super.discoverSessions(request);
        request?.noteSpawnRead?.("m1", "v1");
        return items;
      }
    }

    const zcode = new NotingZcode("zcode", [
      row("zcode", "c1", { parentNativeId: "m1", child: true, subagentType: "Explore", subagentTask: "Find the bug" }),
    ]);
    const claude = new ScriptedAdapter("claude");
    const hermes = new ScriptedAdapter("hermes");
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude, zcode, hermes, codex: new ScriptedAdapter("codex") },
    });

    // First reading: the base holds nothing of the subagents yet.
    await orchestrator.discoverExternalSessions();
    const first = zcode.requests[0] ?? {};
    expect(first.knownSubagents?.tasks.size).toBe(0);
    expect(first.knownSubagents?.readVersions.size).toBe(0);
    expect(first.refreshIds).toBeUndefined();

    // What the reading answered and the version it noted stand in the base.
    const known = orchestrator.db.knownSubagents("zcode");
    expect(known.tasks.get("c1")).toEqual({ type: "Explore", task: "Find the bug" });
    expect(known.readVersions.get("m1")).toBe("v1");

    // The second reading is handed both.
    await orchestrator.discoverExternalSessions();
    const second = zcode.requests[1]?.knownSubagents;
    expect(second?.tasks.get("c1")).toEqual({ type: "Explore", task: "Find the bug" });
    expect(second?.readVersions.get("m1")).toBe("v1");
    // The agents that read no child through a mother receive none of it.
    expect(claude.requests[0]?.knownSubagents).toBeUndefined();
    expect(claude.requests[0]?.noteSpawnRead).toBeUndefined();
    expect(hermes.requests[0]?.knownSubagents).toBeUndefined();
    expect(hermes.requests[0]?.noteSpawnRead).toBeUndefined();
  });

  test("a reading that threw remembers no version", async () => {
    // The agent notes the reading of a mother, then the reading fails: nothing of it is remembered.
    class ThrowingZcode extends ScriptedAdapter {
      public async discoverSessions(request?: DiscoveryRequest): Promise<DiscoveredSession[]> {
        await super.discoverSessions(request);
        request?.noteSpawnRead?.("m1", "v1");
        throw new Error("store unreadable");
      }
    }

    const zcode = new ThrowingZcode("zcode", [
      row("zcode", "c1", { parentNativeId: "m1", child: true, subagentType: "Explore", subagentTask: "Find the bug" }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();

    expect(orchestrator.db.knownSubagents("zcode").readVersions.size).toBe(0);
  });

  test("a reading that answered nothing remembers no version", async () => {
    // The agent notes the reading of a mother, then answers nothing: nothing of it is remembered.
    class SilentZcode extends ScriptedAdapter {
      public async discoverSessions(request?: DiscoveryRequest): Promise<DiscoveredSession[]> {
        await super.discoverSessions(request);
        request?.noteSpawnRead?.("m1", "v1");
        return [];
      }
    }

    const zcode = new SilentZcode("zcode", []);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();

    expect(orchestrator.db.knownSubagents("zcode").readVersions.size).toBe(0);
  });

  test("a mother is kept only for a child that stands in the answer", async () => {
    // The agent notes two mothers and answers a child of one of them alone.
    class NotingTwoZcode extends ScriptedAdapter {
      public async discoverSessions(request?: DiscoveryRequest): Promise<DiscoveredSession[]> {
        const items = await super.discoverSessions(request);
        request?.noteSpawnRead?.("m1", "v1");
        request?.noteSpawnRead?.("m2", "v2");
        return items;
      }
    }

    const zcode = new NotingTwoZcode("zcode", [
      row("zcode", "c2", { parentNativeId: "m2", child: true, subagentType: "Explore", subagentTask: "Find the bug" }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();

    const known = orchestrator.db.knownSubagents("zcode");
    expect(known.readVersions.get("m2")).toBe("v2");
    expect(known.readVersions.has("m1")).toBe(false);
    expect(known.readVersions.size).toBe(1);
  });

  test("a mother is recorded before its children", async () => {
    // The reading answers the child first: the mother is written before it all the same.
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "c1", { parentNativeId: "m1", child: true }),
      row("zcode", "m1"),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: true,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.init();
    const mother = orchestrator.db.getSessionByNativeId("zcode", "m1");
    const child = orchestrator.db.getSessionByNativeId("zcode", "c1");
    expect(child?.parentNativeId).toBe("m1");
    expect(child?.parentSessionId).toBe(mother!.id);
  });

  test("a child whose mother is not read stays a subagent, unlinked", async () => {
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "c1", { parentNativeId: "ghost", child: true }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: true,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.init();
    const child = orchestrator.db.getSessionByNativeId("zcode", "c1");
    expect(child?.parentNativeId).toBe("ghost");
    expect(child?.parentSessionId).toBeNull();
    // The lists hold the main sessions alone: an orphan is not answered.
    expect(orchestrator.listSessions().some((session) => session.id === child!.id)).toBe(false);
  });

  test("the type and the task reach the base", async () => {
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "c1", {
        parentNativeId: "m1",
        child: true,
        subagentType: "general-purpose",
        subagentTask: "Research the dashboard",
      }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: true,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.init();
    const child = orchestrator.db.getSessionByNativeId("zcode", "c1");
    expect(child?.subagentType).toBe("general-purpose");
    expect(child?.subagentTask).toBe("Research the dashboard");
  });

  test("a mother that arrives later links the children that waited", async () => {
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "c1", { parentNativeId: "m1", child: true }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();
    expect(orchestrator.db.getSessionByNativeId("zcode", "c1")?.parentSessionId).toBeNull();

    // The mother comes in a later reading: the child that waited is linked to it.
    zcode.items = [
      row("zcode", "c1", { parentNativeId: "m1", child: true }),
      row("zcode", "m1"),
    ];
    await orchestrator.discoverExternalSessions();
    const mother = orchestrator.db.getSessionByNativeId("zcode", "m1");
    expect(orchestrator.db.getSessionByNativeId("zcode", "c1")?.parentSessionId).toBe(mother!.id);
  });

  test("a mother is announced again with her count when a reading links a child", async () => {
    // The rows are built once: a reading that answers them unchanged changes no record.
    const motherRow = row("zcode", "m1");
    const firstChildRow = row("zcode", "c1", { parentNativeId: "m1", child: true });
    const secondChildRow = row("zcode", "c2", { parentNativeId: "m1", child: true });
    const zcode = new ScriptedAdapter("zcode", [motherRow, firstChildRow]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    const events: ServerEvent[] = [];
    orchestrator.onEvent((event) => events.push(event));
    const motherCounts = (): Array<number | undefined> =>
      events
        .filter(
          (event) =>
            event.type === "session.updated" &&
            (event.payload as SessionRecord).nativeSessionId === "m1",
        )
        .map((event) => (event.payload as SessionRecord).subagentCount);

    // Pass 1: her record without a child, then her record once the reading linked the child.
    await orchestrator.discoverExternalSessions();
    expect(motherCounts()).toEqual([0, 1]);

    // Pass 2 brings a second child: one event more for the mother, count moved.
    zcode.items = [motherRow, firstChildRow, secondChildRow];
    await orchestrator.discoverExternalSessions();
    expect(motherCounts()).toEqual([0, 1, 2]);

    // Pass 3 reads the same sessions unchanged: the mother is announced by nothing.
    const before = events.length;
    await orchestrator.discoverExternalSessions();
    expect(motherCounts()).toEqual([0, 1, 2]);
    expect(events.length).toBe(before);
  });

  test("the mother is announced with her count when the reading itself relinks her child", async () => {
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "c1", { parentNativeId: "m1", child: true }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    const events: ServerEvent[] = [];
    orchestrator.onEvent((event) => events.push(event));
    const motherCounts = (): Array<number | undefined> =>
      events
        .filter(
          (event) =>
            event.type === "session.updated" &&
            (event.payload as SessionRecord).nativeSessionId === "m1",
        )
        .map((event) => (event.payload as SessionRecord).subagentCount);

    // Pass 1 answers the child alone: no mother in the base, the child stays unlinked.
    await orchestrator.discoverExternalSessions();
    expect(orchestrator.db.getSessionByNativeId("zcode", "c1")?.parentSessionId).toBeNull();
    expect(motherCounts()).toEqual([]);

    // Pass 2 brings mother and child together: the write of the child links it to the mother it
    // now holds, so the mother is announced at her arrival with the count 0, then again with the
    // count 1 once the link was written.
    zcode.items = [
      row("zcode", "c1", { parentNativeId: "m1", child: true }),
      row("zcode", "m1"),
    ];
    await orchestrator.discoverExternalSessions();
    expect(motherCounts()).toEqual([0, 1]);
    expect(orchestrator.db.getSessionByNativeId("zcode", "c1")?.parentSessionId).toBe(
      orchestrator.db.getSessionByNativeId("zcode", "m1")!.id,
    );
  });

  test("the rows written before are linked once", async () => {
    const db = new ThinnyDatabase(":memory:");
    const written: Array<[AgentType, string]> = [
      ["zcode", "z-m1"],
      ["zcode", "z-m2"],
      ["zcode", "z-c1"],
      ["zcode", "z-c2"],
      ["zcode", "z-c3"],
      ["hermes", "h-m1"],
      ["hermes", "h-c1"],
      ["hermes", "h-c2"],
    ];
    for (const [agentType, nativeSessionId] of written) {
      db.createSession({
        projectId: null,
        projectName: "No project",
        agentType,
        nativeSessionId,
        cwd: homedir(),
        title: `Session ${nativeSessionId}`,
        origin: "discovered",
      });
    }
    const zcode = new ScriptedAdapter("zcode");
    zcode.parents.set("z-c1", "z-m1");
    zcode.parents.set("z-c2", "z-m1");
    zcode.parents.set("z-c3", "z-m2");
    const hermes = new ScriptedAdapter("hermes");
    hermes.parents.set("h-c1", "h-m1");
    hermes.parents.set("h-c2", "h-m1");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: true,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes, codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.init();
    const idOf = (agentType: AgentType, nativeSessionId: string) =>
      orchestrator!.db.getSessionByNativeId(agentType, nativeSessionId)!;
    expect(idOf("zcode", "z-c1").parentSessionId).toBe(idOf("zcode", "z-m1").id);
    expect(idOf("zcode", "z-c2").parentSessionId).toBe(idOf("zcode", "z-m1").id);
    expect(idOf("zcode", "z-c3").parentSessionId).toBe(idOf("zcode", "z-m2").id);
    expect(idOf("hermes", "h-c1").parentSessionId).toBe(idOf("hermes", "h-m1").id);
    expect(idOf("hermes", "h-c2").parentSessionId).toBe(idOf("hermes", "h-m1").id);
    // One ask by adapter: the ids of the base go over in slices of four hundred.
    expect(zcode.parentCalls).toBe(1);
    expect(hermes.parentCalls).toBe(1);

    // A second start asks nothing more: the flag of the backfill stands.
    await orchestrator.init();
    expect(zcode.parentCalls).toBe(1);
    expect(hermes.parentCalls).toBe(1);
  });

  test("the snapshot and the Slime answer main sessions alone", async () => {
    // The mother is at work: a session found finished is closed, and the Slime shows the open ones.
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "m1", { status: "running" }),
      row("zcode", "c1", { parentNativeId: "m1", child: true, status: "idle" }),
      row("zcode", "c2", { parentNativeId: "m1", child: true, status: "idle" }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();
    const mother = orchestrator.db.getSessionByNativeId("zcode", "m1")!;
    const childIds = ["c1", "c2"].map(
      (nativeId) => orchestrator!.db.getSessionByNativeId("zcode", nativeId)!.id,
    );
    expect(orchestrator.getSnapshot().sessions.map((session) => session.id).sort()).toEqual([
      mother.id,
    ]);
    expect(orchestrator.getSlimeState().activeSessions.map((session) => session.id)).toEqual([
      mother.id,
    ]);

    // The lists show them when the owner asks; the Slime keeps counting the main sessions.
    orchestrator.updateSettings({ subagentsInLists: true });
    expect(orchestrator.getSnapshot().sessions.map((session) => session.id).sort()).toEqual(
      [mother.id, ...childIds].sort(),
    );
    expect(orchestrator.getSlimeState().activeSessions.map((session) => session.id)).toEqual([
      mother.id,
    ]);
  });

  test("a session deleted in its agent is not reborn", async () => {
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "m1"),
      row("zcode", "c1", { parentNativeId: "m1", child: true }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();
    const child = orchestrator.db.getSessionByNativeId("zcode", "c1")!;
    orchestrator.db.deleteSession(child.id);

    // The agent still holds the child: the reading leaves it deleted.
    await orchestrator.discoverExternalSessions();
    expect(orchestrator.db.getSessionByNativeId("zcode", "c1")).toBeNull();
    expect(orchestrator.db.getSessionByNativeId("zcode", "m1")).not.toBeNull();
  });

  test("a subagent at work whose mother left the window is read again through its mother", async () => {
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "m1", { status: "running" }),
      row("zcode", "c1", { parentNativeId: "m1", child: true, status: "running" }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();

    // The mother is no longer in what the reading answers by default: the child alone is, and
    // the reading saw its turn over.
    zcode.items = [
      row("zcode", "c1", { parentNativeId: "m1", child: true, status: "completed", observesWork: true }),
    ];
    await orchestrator.discoverExternalSessions();

    // The re-read asked for the mother, never for the child: a child is read through her.
    const refreshIds = zcode.refreshes[1] ?? [];
    expect(refreshIds).toContain("m1");
    expect(refreshIds).not.toContain("c1");
    // The child carries what the reading answered: its state follows again.
    expect(orchestrator.db.getSessionByNativeId("zcode", "c1")?.status).toBe("completed");
  });

  test("with the setting on, the Slime of the snapshot keeps a running child out", async () => {
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "m1", { status: "running" }),
      row("zcode", "c1", { parentNativeId: "m1", child: true, status: "running" }),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();
    orchestrator.updateSettings({ subagentsInLists: true });

    const snapshot = orchestrator.getSnapshot();
    const motherId = orchestrator.db.getSessionByNativeId("zcode", "m1")!.id;
    const childId = orchestrator.db.getSessionByNativeId("zcode", "c1")!.id;
    // The lists of the snapshot follow the setting.
    expect(snapshot.sessions.map((session) => session.id).sort()).toEqual([childId, motherId].sort());
    // The Slime counts the main sessions alone, whatever the setting.
    expect(snapshot.slimeState.activeSessions.map((session) => session.id)).toEqual([motherId]);
  });

  test("a backfill that fails for one agent does not write its flag", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.createSession({
      projectId: null,
      projectName: "No project",
      agentType: "zcode",
      nativeSessionId: "z-m1",
      cwd: homedir(),
      title: "Session z-m1",
      origin: "discovered",
    });
    const zcode = new ScriptedAdapter("zcode");
    zcode.failParents = true;
    const errors: string[] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args.join(" "));
    };
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: true,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes"), codex: new ScriptedAdapter("codex") },
    });
    try {
      await orchestrator.init();
    } finally {
      console.error = originalError;
    }
    // The flag stands unset: the old children of that agent would else stay unlinked for good.
    expect(orchestrator.db.hasSchemaFlag("subagent_backfill_done")).toBe(false);
    expect(errors.some((line) => line.includes("zcode"))).toBe(true);

    // The next start asks the failed agent again, and the flag is written once it went through.
    const callsAfterFailure = zcode.parentCalls;
    zcode.failParents = false;
    await orchestrator.init();
    expect(zcode.parentCalls).toBe(callsAfterFailure + 1);
    expect(orchestrator.db.hasSchemaFlag("subagent_backfill_done")).toBe(true);
  });
});
