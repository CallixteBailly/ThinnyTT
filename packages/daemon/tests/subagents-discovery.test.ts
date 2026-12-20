import { afterEach, describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import type { AgentAvailability, AgentType, SessionMessage } from "@thinnytt/shared";
import type {
  AgentAdapter,
  DiscoveredSession,
  StartTurnOptions,
  TurnHandle,
  TurnResult,
} from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

/** An agent the test scripts: what its reading answers, and what it says of the parents of its sessions. */
class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public items: DiscoveredSession[];
  /** The parent the store of the agent names for a session, by its native id. */
  public readonly parents = new Map<string, string | null>();
  /** How many times the daemon asked for the parents of the sessions it already holds. */
  public parentCalls = 0;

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

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return this.items;
  }

  public async loadDiscoveredMessages(): Promise<Array<Omit<SessionMessage, "id" | "sessionId">>> {
    return [];
  }

  public async readSessionParents(nativeSessionIds: readonly string[]): Promise<Map<string, string | null>> {
    this.parentCalls += 1;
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
  test("a mother is recorded before its children", async () => {
    // The reading answers the child first: the mother is written before it all the same.
    const zcode = new ScriptedAdapter("zcode", [
      row("zcode", "c1", { parentNativeId: "m1", child: true }),
      row("zcode", "m1"),
    ]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: true,
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes") },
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
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes") },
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
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes") },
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
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes") },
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
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes },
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
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes") },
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
      adapters: { claude: new ScriptedAdapter("claude"), zcode, hermes: new ScriptedAdapter("hermes") },
    });
    await orchestrator.discoverExternalSessions();
    const child = orchestrator.db.getSessionByNativeId("zcode", "c1")!;
    orchestrator.db.deleteSession(child.id);

    // The agent still holds the child: the reading leaves it deleted.
    await orchestrator.discoverExternalSessions();
    expect(orchestrator.db.getSessionByNativeId("zcode", "c1")).toBeNull();
    expect(orchestrator.db.getSessionByNativeId("zcode", "m1")).not.toBeNull();
  });
});
