import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ComputerUseService } from "../src/computer-use";
import {
  computerBatchFromTool,
  computerRequestFromTool,
  computerUseActionRequest,
  computerUseToolSchemas,
} from "../src/computer-use-tools";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";

class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: false, binaryPath: null, acpAvailable: false, version: "none" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: false,
        nativeSessionId: null,
        outputText: "",
        summary: "",
        error: "not started in this test",
      }),
    };
  }
}

// A helper that is never asked anything: these tests stop before a command reaches macOS.
function service(): { service: ComputerUseService; runnerCalls: string[][] } {
  const runnerCalls: string[][] = [];
  const computerUse = new ComputerUseService({
    getConfig: () => ({ enabled: true, requireApproval: false }),
    runner: async (args) => {
      runnerCalls.push(args);
      return { exitCode: 0, stdout: JSON.stringify({ ok: true }), stderr: "" };
    },
  });
  return { service: computerUse, runnerCalls };
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    // A step that failed leaves a timer of nine seconds that reads the base after it is closed:
    // it is cleared here, so the tests after this file never see it.
    orchestrator.clearComputerUseSteps();
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

async function start(): Promise<AssistantSupervisor> {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ assistantProvider: "deterministic", language: "fr", computerUseEnabled: true });
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: new QuietAdapter("claude"), hermes: new QuietAdapter("hermes") },
  });
  await orchestrator.init();
  return new AssistantSupervisor(orchestrator);
}

describe("the key action", () => {
  test("the key is found under its other names, and a list of tokens makes a combo", () => {
    expect(computerUseActionRequest({ action: "key", key: "return" })?.combo).toBe("return");
    expect(computerUseActionRequest({ action: "key", keys: "cmd+c" })?.combo).toBe("cmd+c");
    expect(computerUseActionRequest({ action: "key", shortcut: "ctrl+shift+z" })?.combo).toBe("ctrl+shift+z");
    expect(computerUseActionRequest({ action: "key", combo: ["cmd", "return"] })?.combo).toBe("cmd+return");
    expect(computerUseActionRequest({ action: "key", combo: "Return" })?.combo).toBe("Return");
  });

  test("a combo that is no combo is refused with the names the key takes, and nothing reaches macOS", async () => {
    const { service: computerUse, runnerCalls } = service();
    const res = await computerUse.executeAction({ action: "key", combo: "presse entree" });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("presse entree");
    // The model learns the shape and the tokens, not a bare refusal.
    expect(res.error).toContain("cmd+c");
    expect(res.error).toContain("return");
    expect(runnerCalls).toHaveLength(0);
  });

  test("through the assistant, a key asked under another name is read, and a bad one is explained", async () => {
    const assistant = await start();
    expect(computerRequestFromTool("computer_key", { key: "return" })?.combo).toBe("return");

    const refused = await assistant.executeTool("computer_key", { combo: "appuie sur entree" });
    expect(refused.ok).toBe(false);
    expect(refused.action.ok).toBe(false);
    expect(String(refused.action.summary)).toContain("return");
  });
});

describe("the batch action", () => {
  test("the schema of a batch says what a step is made of", () => {
    const batch = computerUseToolSchemas().find((tool) => tool.name === "computer_batch");
    expect(batch).toBeDefined();
    const steps = batch!.input_schema.properties as Record<string, Record<string, unknown>>;
    const item = steps.steps!.items as { required?: string[]; properties: Record<string, { enum?: string[] }> };
    expect(item.required).toEqual(["action"]);
    expect(item.properties.action!.enum).toContain("key");
    expect(item.properties.action!.enum).toContain("type");
    expect(item.properties.combo).toBeDefined();
    expect(item.properties.pressEnter).toBeDefined();
  });

  test("a step that names no action is said, with the fields it came with", () => {
    const batch = computerBatchFromTool({
      steps: [
        { type: "key", combo: "return" },
        { action: "type", text: "ls" },
      ],
    });
    expect(batch.steps.map((step) => step.action)).toEqual(["type"]);
    expect(batch.dropped).toEqual(['a step without "action" (fields: type, combo)']);
  });

  test("a batch whose no step can run is refused with the shape of a step, and nothing reaches macOS", async () => {
    const { service: computerUse, runnerCalls } = service();
    const res = await computerUse.executeBatch({ steps: [], stopOnError: true });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("\"action\"");
    expect(res.error).toContain("return");
    expect(runnerCalls).toHaveLength(0);
  });

  test("through the assistant, a batch sent in another shape is refused and teaches that shape", async () => {
    const assistant = await start();
    const res = await assistant.executeTool("computer_batch", {
      steps: [{ type: "key", combo: "return" }, { tool: "computer_key" }],
    });
    expect(res.ok).toBe(false);
    expect(String((res.result as { error?: string }).error)).toContain("\"action\"");
    expect(String(res.action.summary)).toContain("\"action\"");
  });
});

describe("the screenshot tool", () => {
  test("for a model that cannot see images, the screenshot says so and points to the text", () => {
    const blind = computerUseToolSchemas({ vision: false }).find((tool) => tool.name === "computer_screenshot");
    expect(blind!.description).toContain("cannot see images");
    expect(blind!.description).toContain("computer_read_ui");
  });

  test("for an agent that reads images, the screenshot keeps telling it to read the file", () => {
    const seeing = computerUseToolSchemas().find((tool) => tool.name === "computer_screenshot");
    expect(seeing!.description).toContain("read that file as an image");
    expect(seeing!.description).not.toContain("cannot see images");
  });
});
