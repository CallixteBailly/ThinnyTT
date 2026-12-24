/**
 * The rule of the default agent (Ruling P2-y): a session created with no agent asked for takes
 * the agent of the settings, unless that one is not installed and exactly one adapter installed
 * declares both `selfSufficient` and `unattended`: the session then takes that adapter, from
 * the flags, never from a name. An agent asked for by `input.agentType` is honored as asked,
 * installed or not.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAvailability } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { QuietAdapter } from "./support/quietServer";

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** A quiet agent that answers not installed: the tool is absent from this Mac of the test. */
class AbsentAdapter extends QuietAdapter {
  public async detect(): Promise<AgentAvailability> {
    const row = await super.detect();
    return { ...row, installed: false };
  }
}

interface Setup {
  /** The agent the settings and the project name. */
  wanted: "claude" | "zcode";
  /** The quiet adapters a case replaces. Every other agent stays quiet with its default flags. */
  thinny?: QuietAdapter;
  claude?: QuietAdapter;
  zcode?: QuietAdapter;
  hermes?: QuietAdapter;
}

async function start(setup: Setup): Promise<{ orchestrator: ThinnyOrchestrator; projectId: string }> {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ defaultAgent: setup.wanted });
  const adapters = {
    thinny: setup.thinny ?? new QuietAdapter("thinny"),
    claude: setup.claude ?? new QuietAdapter("claude"),
    zcode: setup.zcode ?? new QuietAdapter("zcode"),
    hermes: setup.hermes ?? new QuietAdapter("hermes"),
    acp: new QuietAdapter("acp"),
    codex: new QuietAdapter("codex", { unattended: false }),
  };
  const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, buildStamp: null, adapters });
  await orchestrator.init();
  const record = db.upsertProject({
    name: "default-agent",
    path: tempDir("thinny-default-agent-project-"),
    defaultAgent: setup.wanted,
    gitBranch: null,
  });
  return { orchestrator, projectId: record.id };
}

async function stop(orchestrator: ThinnyOrchestrator): Promise<void> {
  await orchestrator.shutdown();
}

describe("the default agent of a session with none asked for", () => {
  test("the built-in agent takes the session when the agent of the settings is absent", async () => {
    // The flags of the built-in agent: it runs alone and unattended.
    const { orchestrator, projectId } = await start({
      wanted: "claude",
      claude: new AbsentAdapter("claude"),
      thinny: new QuietAdapter("thinny", { selfSufficient: true, unattended: true }),
    });
    try {
      const { session } = await orchestrator.createSession({ projectId, cwd: tempDir("thinny-default-agent-cwd-") });
      expect(session.agentType).toBe("thinny");
    } finally {
      await stop(orchestrator);
    }
  });

  test("the agent of the settings holds when it is installed", async () => {
    const { orchestrator, projectId } = await start({ wanted: "claude" });
    try {
      const { session } = await orchestrator.createSession({ projectId, cwd: tempDir("thinny-default-agent-cwd-") });
      expect(session.agentType).toBe("claude");
    } finally {
      await stop(orchestrator);
    }
  });

  test("an agent asked for is honored as asked, installed or not", async () => {
    const { orchestrator, projectId } = await start({
      wanted: "claude",
      hermes: new AbsentAdapter("hermes"),
    });
    try {
      const { session } = await orchestrator.createSession({
        projectId,
        cwd: tempDir("thinny-default-agent-cwd-"),
        agentType: "hermes",
      });
      expect(session.agentType).toBe("hermes");
    } finally {
      await stop(orchestrator);
    }
  });

  test("no adapter installed that declares the two flags: the agent of the settings holds", async () => {
    // The built-in agent runs unattended but declares selfSufficient false here: no installed
    // adapter declares the two flags.
    const { orchestrator, projectId } = await start({
      wanted: "claude",
      claude: new AbsentAdapter("claude"),
      thinny: new QuietAdapter("thinny", { selfSufficient: false, unattended: true }),
    });
    try {
      const { session } = await orchestrator.createSession({ projectId, cwd: tempDir("thinny-default-agent-cwd-") });
      expect(session.agentType).toBe("claude");
    } finally {
      await stop(orchestrator);
    }
  });

  test("two adapters installed that declare the two flags: the agent of the settings holds", async () => {
    const { orchestrator, projectId } = await start({
      wanted: "claude",
      claude: new AbsentAdapter("claude"),
      thinny: new QuietAdapter("thinny", { selfSufficient: true, unattended: true }),
      zcode: new QuietAdapter("zcode", { selfSufficient: true, unattended: true }),
    });
    try {
      const { session } = await orchestrator.createSession({ projectId, cwd: tempDir("thinny-default-agent-cwd-") });
      expect(session.agentType).toBe("claude");
    } finally {
      await stop(orchestrator);
    }
  });

  test("the same fallback under an agent of the settings that is not claude", async () => {
    const { orchestrator, projectId } = await start({
      wanted: "zcode",
      zcode: new AbsentAdapter("zcode"),
      thinny: new QuietAdapter("thinny", { selfSufficient: true, unattended: true }),
    });
    try {
      const { session } = await orchestrator.createSession({ projectId, cwd: tempDir("thinny-default-agent-cwd-") });
      expect(session.agentType).toBe("thinny");
    } finally {
      await stop(orchestrator);
    }
  });
});
