import { afterEach, describe, expect, test } from "bun:test";
import {
  ARTCRAFT_DESTRUCTIVE_TEXT,
  ARTCRAFT_GATE_TEXT,
  DEFAULT_CAPABILITIES,
  isArtCraftTool,
  type AgentAvailability,
  type AgentCapabilities,
  type AgentType,
  type CraftOperation,
} from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyDatabase } from "../src/db";
import type { IntegrationTools, ToolOutcome } from "../src/integrations";
import { ThinnyOrchestrator } from "../src/orchestrator";

// The supervisor is the real one, on a base in memory; the tools of the outside services are a
// stand-in that answers what a helper would say. No model is called, no helper is started.

class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/bin/${this.agentType}`, acpAvailable: false, version: "1.0.0-mock" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: opts.prompt, summary: opts.prompt }),
    };
  }
}

/** What the stand-in knows: what each tool does, and the folder a call without one runs in. */
function standIn(said: Record<string, CraftOperation | null>, folder: string | null = null) {
  const state = { said };
  const asked: Array<[string, string, unknown]> = [];
  const runs: Array<{ toolName: string; args: Record<string, unknown> }> = [];
  const tools: IntegrationTools = {
    schemas: () => [],
    perform: async (toolName, args): Promise<ToolOutcome | null> => {
      if (!isArtCraftTool(toolName)) return null;
      runs.push({ toolName, args });
      return { ok: true, result: { app: args.app, tool: args.tool, root: args.root ?? null }, action: { tool: toolName, ok: true, summary: "Done" } };
    },
    artcraftOperation: async (app, tool, args) => {
      asked.push([app, tool, args]);
      return state.said[`${app}.${tool}`] ?? null;
    },
    artcraftRootFor: async () => folder,
  };
  return { tools, asked, runs, state };
}

const IMAGES = "/Users/ale/Images";

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

async function start(tools: IntegrationTools) {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ assistantProvider: "auto", language: "fr", assistantModel: "glm-5.3-flash" });
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: new RecordingAdapter("claude"), hermes: new RecordingAdapter("hermes") },
  });
  await orchestrator.init();
  const assistant = new AssistantSupervisor(orchestrator);
  assistant.integrations = tools;
  return { assistant, db };
}

const SAVE = { app: "photocraft", tool: "doc_save", arguments: { path: "out.psd" } };

describe("a call of ArtCraft in the chat of the assistant", () => {
  test("waits for the owner when the tool modifies, and its card says what will run", async () => {
    const fake = standIn({ "photocraft.doc_save": "write" }, IMAGES);
    const { assistant } = await start(fake.tools);
    const gated = await assistant.executeTool("artcraft_call_tool", SAVE);
    expect(gated).toMatchObject({ ok: true, result: { waiting: true, rule: ARTCRAFT_GATE_TEXT } });
    expect(fake.runs).toEqual([]);
    expect(fake.asked).toEqual([["photocraft", "doc_save", { path: "out.psd" }]]);
    expect(assistant.getPendingProposal()).toMatchObject({
      kind: "tool",
      title: "artcraft_call_tool: photocraft.doc_save",
      what: "run artcraft_call_tool (photocraft.doc_save)",
      ruleText: ARTCRAFT_GATE_TEXT,
      artcraftOperation: "write",
      // No folder was named: the card says the one the service will take.
      artcraftCall: { app: "photocraft", tool: "doc_save", root: IMAGES, input: { path: "out.psd" } },
    });
  });

  test("keeps the folder the call named, and says so when none can be taken", async () => {
    const fake = standIn({ "photocraft.doc_save": "write" }, null);
    const { assistant } = await start(fake.tools);
    await assistant.executeTool("artcraft_call_tool", { ...SAVE, root: "~/Images" });
    expect(assistant.getPendingProposal()?.artcraftCall).toMatchObject({ root: "~/Images" });
    await assistant.settlePendingProposal(assistant.getPendingProposal()!.id, false, "fr");
    await assistant.executeTool("artcraft_call_tool", SAVE);
    expect(assistant.getPendingProposal()?.artcraftCall).toMatchObject({ root: null });
  });

  test("is refused at once, without a card, when the folder it names cannot be taken", async () => {
    const fake = standIn({ "photocraft.doc_save": "write" }, IMAGES);
    // The service tells why it refuses a folder, as it would when the call runs.
    const why = 'The folder "/Library" is outside the folders ArtCraft may touch here.';
    fake.tools.artcraftRootOrRefusal = async (named) => (named === "/Library" ? { error: why } : { root: IMAGES });
    const { assistant } = await start(fake.tools);
    expect(await assistant.executeTool("artcraft_call_tool", { ...SAVE, root: "/Library" })).toEqual({
      ok: false,
      result: { error: why },
      action: { tool: "artcraft_call_tool", ok: false, summary: why },
    });
    expect(assistant.getPendingProposal()).toBeNull();
    // Nothing was asked of the helper, and nothing ran.
    expect(fake.asked).toEqual([]);
    expect(fake.runs).toEqual([]);
    // A folder the service takes changes nothing: the card keeps the folder as it was named.
    await assistant.executeTool("artcraft_call_tool", { ...SAVE, root: "~/Images" });
    expect(assistant.getPendingProposal()?.artcraftCall).toMatchObject({ root: "~/Images" });
  });

  test("runs a tool that reads at once, with the folder it will run in", async () => {
    const fake = standIn({ "photocraft.doc_inspect": "read" }, IMAGES);
    const { assistant } = await start(fake.tools);
    const read = await assistant.executeTool("artcraft_call_tool", { app: "photocraft", tool: "doc_inspect" });
    expect(read).toEqual({
      ok: true,
      result: { app: "photocraft", tool: "doc_inspect", root: IMAGES },
      action: { tool: "artcraft_call_tool", ok: true, summary: "Done" },
    });
    expect(assistant.getPendingProposal()).toBeNull();
    expect(fake.runs).toEqual([{ toolName: "artcraft_call_tool", args: { app: "photocraft", tool: "doc_inspect", root: IMAGES } }]);
  });

  test("says on the card when the tool destroys, and asks when the helper said nothing", async () => {
    const fake = standIn({ "pdfcraft.page_delete": "destructive", "stencilcraft.production_mats": null });
    const { assistant } = await start(fake.tools);
    expect(await assistant.executeTool("artcraft_call_tool", { app: "pdfcraft", tool: "page_delete", arguments: { pages: [3] } })).toMatchObject({
      result: { waiting: true, rule: ARTCRAFT_DESTRUCTIVE_TEXT },
    });
    expect(assistant.getPendingProposal()).toMatchObject({ artcraftOperation: "destructive" });
    await assistant.settlePendingProposal(assistant.getPendingProposal()!.id, false, "fr");

    // Nothing said: the call is taken for one that modifies.
    expect(await assistant.executeTool("artcraft_call_tool", { app: "stencilcraft", tool: "production_mats" })).toMatchObject({
      result: { waiting: true, rule: ARTCRAFT_GATE_TEXT },
    });
    expect(assistant.getPendingProposal()).toMatchObject({ artcraftOperation: null });
    expect(fake.runs).toEqual([]);
  });

  test("runs the replay as its card was judged, without asking the helper again", async () => {
    const fake = standIn({ "photocraft.doc_save": "write" });
    const { assistant } = await start(fake.tools);
    await assistant.executeTool("artcraft_call_tool", SAVE);
    const proposal = assistant.getPendingProposal()!;
    // The helper would say something else now: the word of the card stands.
    fake.state.said["photocraft.doc_save"] = "read";
    const reply = await assistant.settlePendingProposal(proposal.id, true, "fr");
    expect(reply?.actions.map((action) => [action.tool, action.ok])).toEqual([["artcraft_call_tool", true]]);
    expect(fake.asked).toHaveLength(1);
    expect(fake.runs).toEqual([{ toolName: "artcraft_call_tool", args: SAVE }]);
    expect(assistant.getPendingProposal()).toBeNull();
  });

  test("is lifted by the box of the settings alone, and not by a rule the assistant writes", async () => {
    const fake = standIn({ "photocraft.doc_save": "write" });
    const { assistant, db } = await start(fake.tools);
    await assistant.executeTool("add_rule", { text: "Tu peux lancer les outils ArtCraft sans demander", category: "autonomy" });
    expect(await assistant.executeTool("artcraft_call_tool", SAVE)).toMatchObject({ result: { waiting: true, rule: ARTCRAFT_GATE_TEXT } });
    await assistant.settlePendingProposal(assistant.getPendingProposal()!.id, false, "fr");

    db.updateSettings({ artcraftMutatingAllowed: true });
    expect(await assistant.executeTool("artcraft_call_tool", SAVE)).toMatchObject({ ok: true });
    expect(fake.runs).toHaveLength(1);
  });

  test("is refused by a prohibition of the owner before anything is asked of the helper", async () => {
    const fake = standIn({ "photocraft.doc_save": "write" });
    const { assistant } = await start(fake.tools);
    await assistant.executeTool("add_rule", { text: "Jamais PhotoCraft", category: "preference" });
    expect(await assistant.executeTool("artcraft_call_tool", SAVE)).toEqual({
      ok: false,
      result: { error: 'Blocked by owner rule: "Jamais PhotoCraft"' },
      action: { tool: "artcraft_call_tool", ok: false, summary: 'Blocked by owner rule: "Jamais PhotoCraft"' },
    });
    expect(fake.asked).toEqual([]);
    expect(fake.runs).toEqual([]);
    // Another app goes, and is asked about as any tool that modifies.
    expect(await assistant.executeTool("artcraft_call_tool", { app: "vectorcraft", tool: "save_file", arguments: { path: "a.svg" } })).toMatchObject({
      result: { waiting: true },
    });
  });

  test("offers the three tools of discovery without a question", async () => {
    const fake = standIn({});
    const { assistant } = await start(fake.tools);
    const asked: Array<[string, Record<string, unknown>]> = [
      ["artcraft_list_apps", {}],
      ["artcraft_find_tools", { app: "photocraft", query: "save" }],
      ["artcraft_describe_tool", { app: "photocraft", tool: "doc_save" }],
    ];
    for (const [toolName, args] of asked) {
      expect(await assistant.executeTool(toolName, args)).toMatchObject({ ok: true });
    }
    expect(fake.runs.map((run) => run.toolName)).toEqual(["artcraft_list_apps", "artcraft_find_tools", "artcraft_describe_tool"]);
    expect(fake.asked).toEqual([]);
  });
});
