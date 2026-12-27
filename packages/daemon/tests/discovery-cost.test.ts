import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveryRequest, DiscoveredSession, StartTurnOptions } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

/**
 * An agent that answers the same reading every time it is asked. A reading that brings nothing
 * new is the common case twice a minute on a machine that holds thousands of sessions.
 */
class SteadyAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, discovery: true };
  public readings = 0;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(_request: DiscoveryRequest = {}): Promise<DiscoveredSession[]> {
    this.readings += 1;
    return this.agentType === "zcode" ? sessions("zcode") : [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): never {
    throw new Error("A reading alone never starts a turn");
  }
}

/** Fixed once: two readings must bring the very same rows, dates included. */
const BASE_MS = Date.now() - 24 * 60 * 60 * 1000;
const COUNT = 300;

/** Finished sessions whose folder is the home: no project and no git call, only the writing. */
function sessions(agentType: AgentType): DiscoveredSession[] {
  const items: DiscoveredSession[] = [];
  for (let index = 0; index < COUNT; index += 1) {
    items.push({
      agentType,
      nativeSessionId: `steady-${index}`,
      cwd: homedir(),
      title: `Session ${index}`,
      titleSource: "agent",
      status: "completed",
      lastSummary: "Outcome: completed",
      createdAt: new Date(BASE_MS - index * 60_000).toISOString(),
      updatedAt: new Date(BASE_MS - index * 30_000).toISOString(),
      archivedAt: null,
    });
  }
  return items;
}

let orchestrator: ThinnyOrchestrator | null = null;
let folder = "";
let observer: Database | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  observer?.close();
  observer = null;
  if (folder) {
    const gone = folder;
    folder = "";
    rmSync(gone, { recursive: true, force: true });
  }
});

/** How many times other connections committed since the observer opened: unchanged when nothing was written. */
const dataVersion = () => (observer!.query("PRAGMA data_version").get() as { data_version: number }).data_version;

describe("A reading of the sessions of the other agents that changes nothing", () => {
  test("writes nothing: the second reading over the same sessions commits no change", async () => {
    folder = mkdtempSync(join(tmpdir(), "thinny-reading-"));
    const db = new ThinnyDatabase(join(folder, "thinny.sqlite"));
    observer = new Database(join(folder, "thinny.sqlite"), { readonly: true });
    const zcode = new SteadyAdapter("zcode");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new SteadyAdapter("claude"), zcode, hermes: new SteadyAdapter("hermes"), codex: new SteadyAdapter("codex") },
    });

    const first = await orchestrator.discoverExternalSessions();
    expect(first).toHaveLength(COUNT);
    const afterFirst = dataVersion();

    const second = await orchestrator.discoverExternalSessions();
    expect(second).toHaveLength(COUNT);
    expect(zcode.readings).toBe(2);
    expect(dataVersion()).toBe(afterFirst);
  });

  test("gives the event loop its turn between sessions: a timer of the daemon runs during the reading", async () => {
    const zcode = new SteadyAdapter("zcode");
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      // A test hands the turn over before every session; the daemon does so every few milliseconds.
      discoverSliceMs: 0,
      adapters: { claude: new SteadyAdapter("claude"), zcode, hermes: new SteadyAdapter("hermes"), codex: new SteadyAdapter("codex") },
    });

    let beats = 0;
    const beat = setInterval(() => {
      beats += 1;
    }, 1);
    try {
      await orchestrator.discoverExternalSessions();
      await orchestrator.discoverExternalSessions();
    } finally {
      clearInterval(beat);
    }
    expect(beats).toBeGreaterThan(10);
  });
});
