import { afterEach, describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ServerEvent, type SessionMessage, type SessionStatus } from "@thinnytt/shared";
import type {
  AgentAdapter,
  DiscoveryRequest,
  DiscoveredSession,
  StartTurnOptions,
  TurnHandle,
  TurnResult,
} from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

/**
 * An agent whose sessions the test changes between two readings. It stands for every agent whose
 * real adapter reads a store on disk, Codex included: a run without an isolated home would
 * otherwise mix the sessions of the owner into the ones counted here.
 */
class ReadingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Asked for its sessions: these tests drive the walks of discovery. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, discovery: true };
  public items: DiscoveredSession[];
  /** What the agent answers about a session it is asked about by id. */
  public readonly byId = new Map<string, DiscoveredSession>();
  public requests: DiscoveryRequest[] = [];
  public readings = 0;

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

  public async discoverSessions(request: DiscoveryRequest = {}): Promise<DiscoveredSession[]> {
    this.readings += 1;
    this.requests.push(request);
    const recent = this.items.map((item) => item.nativeSessionId);
    const reread = (request.refreshIds ?? [])
      .filter((id) => !recent.includes(id) && this.byId.has(id))
      .map((id) => this.byId.get(id)!);
    return [...this.items, ...reread];
  }

  /** What the agent's own log says of a session, and how many times it was read. */
  public transcript: Array<Omit<SessionMessage, "id" | "sessionId">> = [];
  public transcriptReads = 0;

  public async loadDiscoveredMessages(): Promise<Array<Omit<SessionMessage, "id" | "sessionId">>> {
    this.transcriptReads += 1;
    return this.transcript;
  }

  private endTurn: ((result: TurnResult) => void) | null = null;

  /** A turn of the daemon lasts until the test ends it. Its session of the agent is known at once. */
  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    opts.callbacks.onNativeSessionId?.(NATIVE_ID);
    const resultPromise = new Promise<TurnResult>((resolve) => {
      this.endTurn = resolve;
    });
    return {
      handle: {
        cancel: async () => {
          this.endTurn?.(this.turnResult(false));
        },
      },
      resultPromise,
    };
  }

  /** Ends the turn the daemon drives. */
  public finishTurn(): void {
    this.endTurn?.(this.turnResult(true));
    this.endTurn = null;
  }

  /** Ends the turn the daemon drives with a failure. */
  public failTurn(): void {
    this.endTurn?.({ ok: false, nativeSessionId: NATIVE_ID, outputText: "", summary: "Boom", error: "Boom" });
    this.endTurn = null;
  }

  private turnResult(ok: boolean): TurnResult {
    return ok
      ? { ok, nativeSessionId: NATIVE_ID, outputText: "Done", summary: "Done" }
      : { ok, nativeSessionId: NATIVE_ID, outputText: "", summary: "Cancelled", cancelled: true };
  }
}

const NATIVE_ID = "zcode-live-1";

/** Ten minutes before the clock: a session found here is inside the window where the daemon keeps it open. */
const BASE_MS = () => Date.now() - 10 * 60 * 1000;

/** A session that failed at one minute, or finished at another: no folder, so no project and no git call.
 * Its dates follow the clock: written in the calendar, they left the window the day after and the
 * daemon closed a session these tests hold as open. */
function row(status: SessionStatus, lastSummary: string, minute: number): DiscoveredSession {
  return {
    agentType: "zcode",
    nativeSessionId: NATIVE_ID,
    cwd: homedir(),
    title: "Fix aggregation scope",
    status,
    lastSummary,
    createdAt: new Date(BASE_MS() - 60 * 60 * 1000).toISOString(),
    updatedAt: new Date(BASE_MS() + minute * 60 * 1000).toISOString(),
    archivedAt: null,
  };
}

async function waitFor(condition: () => boolean, ms = 3000): Promise<void> {
  const end = performance.now() + ms;
  while (!condition()) {
    if (performance.now() > end) throw new Error("The condition was not met in time");
    await Bun.sleep(5);
  }
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

describe("ThinnyOrchestrator reads the sessions of the other agents again", () => {
  test("on its own while it runs: a session that failed and then finished does not stay failed until a restart", async () => {
    const zcode = new ReadingAdapter("zcode", [row("error", "Error: Usage limit reached", 1)]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: true,
      discoverIntervalMs: 15,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes"), codex: new ReadingAdapter("codex") },
    });
    const events: ServerEvent[] = [];
    orchestrator.onEvent((event) => events.push(event));
    const rowOf = () => orchestrator!.db.getSessionByNativeId("zcode", NATIVE_ID);
    const announcements = () => events.filter((event) => event.type === "session.updated").length;

    await orchestrator.init();
    expect(rowOf()?.status).toBe("error");
    expect(announcements()).toBe(1);
    const failedSince = rowOf()!.statusSince;

    zcode.items = [row("completed", "Outcome: completed", 2)];
    await waitFor(() => rowOf()?.status === "completed");
    // The date of the status moved with the status.
    expect(rowOf()!.statusSince).not.toBe(failedSince);
    expect(Number.isNaN(Date.parse(rowOf()!.statusSince!))).toBe(false);
    expect(announcements()).toBe(2);

    // Readings that change nothing announce nothing to the web.
    const readings = zcode.readings;
    const announced = announcements();
    await waitFor(() => zcode.readings >= readings + 3);
    expect(announcements()).toBe(announced);

    await orchestrator.shutdown();
    orchestrator = null;
    const stoppedAt = zcode.readings;
    await Bun.sleep(80);
    expect(zcode.readings).toBe(stoppedAt);
  });

  test("only at the start and on request unless the daemon asks for more: what changed is announced, the rest is not", async () => {
    const zcode = new ReadingAdapter("zcode", [row("error", "Error: Usage limit reached", 1)]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: true,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes"), codex: new ReadingAdapter("codex") },
    });
    const events: ServerEvent[] = [];
    orchestrator.onEvent((event) => events.push(event));
    const rowOf = () => orchestrator!.db.getSessionByNativeId("zcode", NATIVE_ID);
    const announcements = () => events.filter((event) => event.type === "session.updated").length;

    await orchestrator.init();
    expect(zcode.readings).toBe(1);
    expect(rowOf()?.status).toBe("error");
    const failedSince = rowOf()!.statusSince;
    await Bun.sleep(60);
    // Nothing asked for a new reading: the sessions are read as they were at the start.
    expect(zcode.readings).toBe(1);

    // A session read again and found the same is kept and announced by nothing.
    expect(await orchestrator.discoverExternalSessions()).toHaveLength(1);
    expect(announcements()).toBe(1);
    expect(rowOf()!.statusSince).toBe(failedSince);

    // Found changed, it is announced, and the date of its status moves with its status.
    zcode.items = [row("completed", "Outcome: completed", 2)];
    await orchestrator.discoverExternalSessions();
    expect(rowOf()?.status).toBe("completed");
    expect(announcements()).toBe(2);
    expect(rowOf()!.statusSince).not.toBe(failedSince);
    const finishedSince = rowOf()!.statusSince;

    // Read again and found the same as before: neither is touched.
    await orchestrator.discoverExternalSessions();
    expect(announcements()).toBe(2);
    expect(rowOf()!.statusSince).toBe(finishedSince);
  });

  test("by id once they are no longer among the recent ones: a session shown open or failed is not left as it was last seen", async () => {
    const zcode = new ReadingAdapter("zcode", [row("error", "Error: Usage limit reached", 1)]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes"), codex: new ReadingAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();
    expect(orchestrator.db.getSessionByNativeId("zcode", NATIVE_ID)?.status).toBe("error");

    // The session left the recent ones, and finished since.
    zcode.items = [];
    zcode.byId.set(NATIVE_ID, row("completed", "Outcome: completed", 2));
    await orchestrator.discoverExternalSessions();
    expect(zcode.requests.at(-1)?.refreshIds).toContain(NATIVE_ID);
    expect(orchestrator.db.getSessionByNativeId("zcode", NATIVE_ID)?.status).toBe("completed");

    // A finished session is not asked about again.
    await orchestrator.discoverExternalSessions();
    expect(zcode.requests.at(-1)?.refreshIds ?? []).not.toContain(NATIVE_ID);
  });

  test("and leaves no subagent open: read from the agent of its parent, it is closed at once", async () => {
    const subagent: DiscoveredSession = {
      ...row("error", "Error: Usage limit reached", 1),
      nativeSessionId: "subagent-1",
      child: true,
    };
    const zcode = new ReadingAdapter("zcode", [row("idle", "Working", 1), subagent]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes"), codex: new ReadingAdapter("codex") },
    });

    await orchestrator.discoverExternalSessions();
    expect(orchestrator.db.getSessionByNativeId("zcode", NATIVE_ID)?.closedAt).toBeNull();
    const child = orchestrator.db.getSessionByNativeId("zcode", "subagent-1");
    expect(child?.status).toBe("error");
    expect(child?.closedAt).toBeTruthy();
  });

  test("shows at work a session of an agent whose turn runs: open again if it was closed, closed once its turn is over", async () => {
    const reading = (status: SessionStatus, lastSummary: string, minute: number): DiscoveredSession => ({
      ...row(status, lastSummary, minute),
      observesWork: true,
    });
    const zcode = new ReadingAdapter("zcode", [reading("completed", "Outcome: completed", 0)]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes"), codex: new ReadingAdapter("codex") },
    });
    const rowOf = () => orchestrator!.db.getSessionByNativeId("zcode", NATIVE_ID);

    // Finished: closed, as it is when a reading finds a session finished.
    await orchestrator.discoverExternalSessions();
    expect(rowOf()?.closedAt).toBeTruthy();

    // The owner asks it something else in its agent.
    zcode.items = [reading("running", "POur les prestations il faut rajouter une taille", 1)];
    await orchestrator.discoverExternalSessions();
    expect(rowOf()?.status).toBe("running");
    expect(rowOf()?.closedAt).toBeNull();
    expect(rowOf()?.lastSummary).toBe("POur les prestations il faut rajouter une taille");

    // Its turn over.
    zcode.items = [reading("completed", "Outcome: completed", 2)];
    await orchestrator.discoverExternalSessions();
    expect(rowOf()?.status).toBe("completed");
    expect(rowOf()?.closedAt).toBeTruthy();
  });

  test("but leaves the state of work of a session it drives itself, whatever the reading says", async () => {
    const zcode = new ReadingAdapter("zcode", []);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes"), codex: new ReadingAdapter("codex") },
    });
    await orchestrator.init();

    // The daemon drives a turn of a session of ZCode, whose reading keeps the outcome of the turn before.
    const created = await orchestrator.createSession({ cwd: "/tmp/driven-demo", agentType: "zcode", prompt: "Continue" });
    const rowOf = () => orchestrator!.db.getSession(created.session.id);
    expect(rowOf()?.status).toBe("running");
    zcode.items = [{ ...row("completed", "Outcome: completed", 0), observesWork: true }];

    await orchestrator.discoverExternalSessions();
    expect(rowOf()?.status).toBe("running");

    zcode.finishTurn();
    await created.turnPromise;
    expect(rowOf()?.status).toBe("completed");
  });

  test("and leaves the failure of a session it runs itself: a reading that finds it at rest does not wipe the error, nor the Retry action with it", async () => {
    const zcode = new ReadingAdapter("zcode", []);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes"), codex: new ReadingAdapter("codex") },
    });
    await orchestrator.init();

    // The daemon drives a turn and the turn fails. The agent then reads its session as at rest.
    const created = await orchestrator.createSession({ cwd: "/tmp/driven-demo", agentType: "zcode", prompt: "Continue" });
    const rowOf = () => orchestrator!.db.getSession(created.session.id);
    zcode.failTurn();
    await created.turnPromise;
    expect(rowOf()?.status).toBe("error");

    zcode.items = [row("idle", "", 0)];
    await orchestrator.discoverExternalSessions();
    expect(rowOf()?.status).toBe("error");
    expect(rowOf()?.lastSummary).toBe("Boom");

    // A session its own agent is shown to run is at work again, whoever restarted it.
    zcode.items = [{ ...row("running", "", 0), observesWork: true }];
    await orchestrator.discoverExternalSessions();
    expect(rowOf()?.status).toBe("running");
  });

  test("and reads again, each time its page is read, the transcript of a session left to its agent, never over one ThinnyTT wrote in", async () => {
    const zcode = new ReadingAdapter("zcode", [row("completed", "Outcome: completed", 0)]);
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes"), codex: new ReadingAdapter("codex") },
    });
    await orchestrator.discoverExternalSessions();
    const external = orchestrator.db.getSessionByNativeId("zcode", NATIVE_ID)!;
    const said = (role: "user" | "assistant", content: string) => ({
      role,
      content,
      toolName: null,
      toolInput: null,
      createdAt: new Date().toISOString(),
    });

    // Nothing of ThinnyTT's in that session: its page reads the transcript where it lives, in the agent.
    zcode.transcript = [said("user", "Corrige le panier")];
    let detail = await orchestrator.getSessionDetail(external.id);
    expect(detail?.messages.map((m) => m.content)).toEqual(["Corrige le panier"]);
    expect(zcode.transcriptReads).toBe(1);

    // The agent went on: the next reading of the page says what it wrote since.
    zcode.transcript = [...zcode.transcript, said("assistant", "Je regarde le composant.")];
    detail = await orchestrator.getSessionDetail(external.id);
    expect(detail?.messages.map((m) => m.content)).toEqual(["Corrige le panier", "Je regarde le composant."]);
    expect(orchestrator.db.listMessages(external.id).map((m) => m.content)).toEqual(["Corrige le panier", "Je regarde le composant."]);

    // ThinnyTT writes in that session, driving a turn: from there its transcript is its own, and the
    // agent's log is not read again, during the turn nor after it.
    const sent = orchestrator.sendMessageToSession(external.id, "Continue");
    const reads = zcode.transcriptReads;
    detail = await orchestrator.getSessionDetail(external.id);
    expect(detail?.messages.some((m) => m.content === "Continue")).toBe(true);
    expect(zcode.transcriptReads).toBe(reads);
    zcode.finishTurn();
    await sent.turnPromise;
    // What the agent answered that turn is in the transcript too, as ThinnyTT read it.
    detail = await orchestrator.getSessionDetail(external.id);
    expect(detail?.messages.map((m) => m.content)).toEqual(["Corrige le panier", "Je regarde le composant.", "Continue", "Done"]);
    expect(zcode.transcriptReads).toBe(reads);

    // A session ThinnyTT created is read from its agent's log only when it holds nothing at all.
    const created = await orchestrator.createSession({ cwd: "/tmp/driven-demo", agentType: "zcode", prompt: "Start" });
    const before = zcode.transcriptReads;
    detail = await orchestrator.getSessionDetail(created.session.id);
    expect(detail?.messages.some((m) => m.content === "Corrige le panier")).toBe(false);
    expect(zcode.transcriptReads).toBe(before);
    zcode.finishTurn();
    await created.turnPromise;
  });
});
