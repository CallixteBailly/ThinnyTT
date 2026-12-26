import { describe, expect, test } from "bun:test";
import { CRAFT_APP_IDS, craftApp, craftPageUrl, type CraftAppStatus, type CraftStatus } from "@thinnytt/shared";
import { CraftServiceError, type CraftCallResult } from "../src/artcraft";
import { DaemonIntegrationTools, type IntegrationServices } from "../src/integrations";
import type { McpToolDefinition } from "../src/thinny-agent/mcp-client";

// The service of ArtCraft is a fake held in memory: no helper is started, nothing leaves this file.
const HOME = "/Users/ale";
const FILES = `${HOME}/.thinnytt/artcraft/files`;
const TOOLS = ["artcraft_list_apps", "artcraft_find_tools", "artcraft_describe_tool", "artcraft_call_tool"];
const OFF =
  "ArtCraft has no helper on this Mac. The owner installs one in Settings, Plugins, ArtCraft, or gives the path of one.";

/** The names and annotations are those the real helpers published on 2026-12-26. */
const LISTINGS: Record<string, McpToolDefinition[]> = {
  photocraft: [
    {
      name: "doc_open",
      description: "Open a document from a path.",
      inputSchema: { type: "object", properties: { path: { type: "string", description: "The file to open." } }, required: ["path"] },
      annotations: { readOnlyHint: false },
    },
    {
      name: "doc_inspect",
      description: "What the active document holds: its size, its layers.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    {
      name: "render_preview",
      description: "Render the flattened document and answer a PNG image.",
      inputSchema: { type: "object", properties: { max_side: { type: "number" } } },
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    {
      name: "doc_save",
      description: "Save the document.",
      inputSchema: { type: "object", properties: { path: { type: "string" }, format: { type: "string", enum: ["PSD", "PNG"] } }, required: ["path"] },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
  ],
  stencilcraft: [
    { name: "machine_capabilities", description: "Full capabilities of one machine.", inputSchema: { type: "object", properties: { model: { type: "string" } } } },
    {
      name: "tile_preview",
      description: "Write one SVG page showing every sheet of the tiling.",
      inputSchema: { type: "object", properties: { path: { type: "string" }, columns: { type: "number" } }, required: ["path"] },
    },
  ],
};

interface Call {
  app: string;
  tool: string;
  arguments?: unknown;
  root?: string;
}

type Answer = (input: Call) => CraftCallResult | "throws";

/** The answers the fake service gives, by tool; a tool without one answers a short text. */
const ANSWERS: Record<string, Answer> = {
  doc_inspect: () => ({ ok: true, outcome: { text: '{\n   "name": "a.psd",\n   "layers": 3\n}', isError: false }, root: FILES, images: [], imagesDropped: 0 }),
  doc_open: () => ({ ok: true, outcome: { text: "42", isError: false }, root: FILES, images: [], imagesDropped: 0 }),
  doc_save: (input) =>
    JSON.stringify(input.arguments).includes("../elsewhere")
      ? { ok: false, code: "path_outside", error: `Refused: "../elsewhere/a.psd" is a path outside the folder of this call (${FILES}).` }
      : { ok: true, outcome: { text: "Saved.", isError: false }, root: FILES, images: [], imagesDropped: 0 },
  render_preview: () => ({
    ok: true,
    outcome: { text: "Rendered.", isError: false },
    root: FILES,
    images: [`${FILES}/results/1.png`, `${FILES}/results/2.png`],
    imagesDropped: 1,
  }),
  boom: () => ({ ok: true, outcome: { text: "  No document is open.  ", isError: true }, root: FILES, images: [], imagesDropped: 0 }),
  died: () => "throws",
};

function row(id: string, state: CraftAppStatus["state"]): CraftAppStatus {
  const app = craftApp(id)!;
  const hasHelper = state === "found" || state === "ready" || state === "failed";
  return {
    id,
    name: app.name,
    category: app.category,
    state,
    helper: hasHelper ? `/tools/${id}-cli` : null,
    helperSource: hasHelper ? "tools" : null,
    installed: false,
    bundle: state === "app_only" ? `/Applications/${app.name}.app` : null,
    version: state === "ready" ? "1.2.3" : null,
    tools: state === "ready" ? (LISTINGS[id]?.length ?? 0) : null,
    error: state === "failed" ? "The helper refused: both roots are required." : null,
    page: craftPageUrl(id),
    install: null,
  };
}

function statusOf(states: Record<string, CraftAppStatus["state"]>): CraftStatus {
  const apps = CRAFT_APP_IDS.map((id) => row(id, states[id] ?? "missing"));
  return {
    supported: true,
    roots: [`${HOME}/Images`],
    forAgents: [],
    mutatingAllowed: false,
    defaultRoot: FILES,
    readyCount: apps.filter((app) => app.state === "ready").length,
    apps,
  };
}

interface FakeCraft {
  service: NonNullable<IntegrationServices["artcraft"]>;
  calls: Call[];
  listed: string[];
  operations: Array<[string, string, unknown]>;
  roots: unknown[];
}

function fakeCraft(
  states: Record<string, CraftAppStatus["state"]>,
  said: Record<string, Answer> = ANSWERS,
  operations: Record<string, "read" | "write" | "destructive"> = {},
): FakeCraft {
  const calls: Call[] = [];
  const listed: string[] = [];
  const asked: FakeCraft["operations"] = [];
  const roots: unknown[] = [];
  const service = {
    status: () => statusOf(states),
    listing: async (appId: string) => {
      listed.push(appId);
      const tools = LISTINGS[appId];
      if (!tools) throw new CraftServiceError("no_helper", `The helper of ${appId} does not stand on this Mac.`);
      return { tools, version: "1.2.3", listedAt: 1 };
    },
    call: async (input: Call): Promise<CraftCallResult> => {
      calls.push(input);
      const answer = said[input.tool];
      if (answer === undefined) return { ok: true, outcome: { text: "Done.", isError: false }, root: input.root ?? FILES, images: [], imagesDropped: 0 };
      const result = answer(input);
      if (result === "throws") throw new CraftServiceError("server_failed", "The helper died.");
      return result;
    },
    operation: async (app: string, tool: string, args?: unknown) => {
      asked.push([app, tool, args]);
      return operations[`${app}.${tool}`] ?? null;
    },
    rootFor: async (named: unknown) => {
      roots.push(named);
      return FILES;
    },
  };
  return { service: service as unknown as NonNullable<IntegrationServices["artcraft"]>, calls, listed, operations: asked, roots };
}

function services(craft: FakeCraft | null = null): IntegrationServices {
  return {
    linear: null,
    notion: null,
    n8n: null,
    composio: null,
    openconnector: null,
    vault: null,
    artcraft: craft ? craft.service : null,
    browser: () => null,
    settings: () => ({ isolatedBrowserEnabled: false, isolatedBrowserRunner: "chrome", openConnectorAdded: [] }),
  };
}

async function offered(tools: DaemonIntegrationTools): Promise<string[]> {
  await tools.refresh();
  return tools.schemas().map((tool) => tool.name);
}

describe("the four tools of discovery of ArtCraft", () => {
  test("lend nothing while no helper stands on the Mac, and refuse a call in one line", async () => {
    const none = new DaemonIntegrationTools(services());
    expect(await offered(none)).toEqual([]);
    expect(await none.perform("artcraft_call_tool", { app: "photocraft", tool: "doc_save" })).toMatchObject({ ok: false, result: { error: OFF } });
    expect(await none.perform("artcraft_find_tools", { app: "photocraft", query: "save" })).toMatchObject({ ok: false, result: { error: OFF } });

    const empty = fakeCraft({});
    expect(await offered(new DaemonIntegrationTools(services(empty)))).toEqual([]);
  });

  test("lend the four once one helper stands, ready or found, and name in the first what it can drive", async () => {
    const ready = fakeCraft({ photocraft: "ready", stencilcraft: "found", vectorcraft: "failed", cadcraft: "app_only" });
    const tools = new DaemonIntegrationTools(services(ready));
    expect(await offered(tools)).toEqual(TOOLS);
    const first = tools.schemas()[0]!;
    expect(first.name).toBe("artcraft_list_apps");
    expect(first.description).toContain("PhotoCraft");
    expect(first.description).toContain("StencilCraft");
    expect(first.description).toContain("VectorCraft");
    expect(first.description).not.toContain("CADCraft");
    for (const tool of tools.schemas()) {
      expect(tool.input_schema.type).toBe("object");
      expect(tool.description.length).toBeGreaterThan(40);
    }
  });

  test("list the apps as they stand on this Mac, with the folders a call may touch", async () => {
    const fake = fakeCraft({ photocraft: "ready", cadcraft: "app_only", vectorcraft: "failed" });
    const tools = new DaemonIntegrationTools(services(fake));
    await tools.refresh();
    const listed = await tools.perform("artcraft_list_apps", {});
    expect(listed?.ok).toBe(true);
    expect(listed?.result).toMatchObject({
      ready: 1,
      available: ["photocraft", "vectorcraft"],
      roots: [`${HOME}/Images`],
      defaultRoot: FILES,
    });
    const apps = (listed?.result as { apps: Array<Record<string, unknown>> }).apps;
    expect(apps).toHaveLength(18);
    expect(apps.find((app) => app.id === "photocraft")).toEqual({
      id: "photocraft",
      name: "PhotoCraft",
      category: craftApp("photocraft")!.category,
      state: "ready",
      version: "1.2.3",
      tools: 4,
    });
    expect(apps.find((app) => app.id === "cadcraft")).toMatchObject({ state: "app_only", version: null, tools: null });
    expect(apps.find((app) => app.id === "vectorcraft")).toMatchObject({ state: "failed" });
    // Nothing else of the owner travels: no path of a helper, no cause of a failure.
    expect(Object.keys(apps[0]!).sort()).toEqual(["category", "id", "name", "state", "tools", "version"]);
    expect(listed?.action).toMatchObject({ tool: "artcraft_list_apps", ok: true, summary: "1 app ready" });
  });

  test("find the tools of one app by words of their name and their description", async () => {
    const fake = fakeCraft({ photocraft: "ready" });
    const tools = new DaemonIntegrationTools(services(fake));
    await tools.refresh();
    const found = await tools.perform("artcraft_find_tools", { app: "photocraft", query: "save document" });
    expect(found?.ok).toBe(true);
    expect(found?.result).toEqual({
      app: "photocraft",
      count: 1,
      more: false,
      tools: [{ name: "doc_save", description: "Save the document.", operation: "write", required: ["path"] }],
    });
    // Every word must be found, in the name or the description, whatever their case; by name then.
    const both = await tools.perform("artcraft_find_tools", { app: "photocraft", query: "Document" });
    expect((both?.result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name)).toEqual(["doc_inspect", "doc_open", "doc_save", "render_preview"]);
    expect(both?.result).toMatchObject({ count: 4, more: false });
    // Cut to the limit asked, with a word that says there is more.
    const cut = await tools.perform("artcraft_find_tools", { app: "photocraft", query: "document", limit: 2 });
    expect(cut?.result).toMatchObject({ count: 2, more: true });
    expect((cut?.result as { tools: unknown[] }).tools).toHaveLength(2);
    // The listing is asked for the app named, and the arguments are checked.
    expect(fake.listed).toEqual(["photocraft", "photocraft", "photocraft"]);
    expect(await tools.perform("artcraft_find_tools", { query: "save" })).toMatchObject({ ok: false, result: { error: '"app" is required' } });
    expect(await tools.perform("artcraft_find_tools", { app: "cadcraft", query: "save" })).toMatchObject({
      ok: false,
      result: { error: "The helper of cadcraft does not stand on this Mac." },
    });
    expect(fake.listed).toEqual(["photocraft", "photocraft", "photocraft", "cadcraft"]);
    // A tool of ArtCraft is never run through this one.
    expect(fake.calls).toEqual([]);
  });

  test("describe one tool whole, and cut its schema past a certain length", async () => {
    const fake = fakeCraft({ photocraft: "ready", stencilcraft: "ready" });
    const tools = new DaemonIntegrationTools(services(fake));
    await tools.refresh();
    const whole = await tools.perform("artcraft_describe_tool", { app: "photocraft", tool: "doc_save" });
    expect(whole?.result).toEqual({
      app: "photocraft",
      tool: { name: "doc_save", description: "Save the document.", operation: "write" },
      parameters: [
        { name: "path", required: true, type: "string", description: "" },
        { name: "format", required: false, type: "string", description: "", enum: ["PSD", "PNG"] },
      ],
      inputSchema: { type: "object", properties: { path: { type: "string" }, format: { type: "string", enum: ["PSD", "PNG"] } }, required: ["path"] },
      schemaTooLong: false,
    });
    // Without an annotation, the name and the arguments decide: this one writes a file to a path.
    expect(await tools.perform("artcraft_describe_tool", { app: "stencilcraft", tool: "tile_preview" })).toMatchObject({
      result: { tool: { name: "tile_preview", operation: "write" } },
    });
    expect(await tools.perform("artcraft_describe_tool", { app: "stencilcraft", tool: "machine_capabilities" })).toMatchObject({
      result: { tool: { operation: "read" } },
    });
    expect(await tools.perform("artcraft_describe_tool", { app: "photocraft", tool: "nope" })).toMatchObject({
      ok: false,
      result: { error: 'PhotoCraft lists no tool "nope".' },
    });
    expect(await tools.perform("artcraft_describe_tool", { app: "photocraft" })).toMatchObject({ ok: false, result: { error: '"tool" is required' } });
    expect(fake.calls).toEqual([]);
  });

  test("describe a tool whose schema is too long by its parameters alone, and say so", async () => {
    // Twenty parameters said at length: past the bound even once each string is cut.
    const properties: Record<string, unknown> = {};
    for (let index = 0; index < 20; index += 1) properties[`option_${index}`] = { type: "string", description: "x".repeat(2000) };
    LISTINGS.effectcraft = [{ name: "doc_export", description: "Export.", inputSchema: { type: "object", properties, required: ["option_0"] } }];
    try {
      const tools = new DaemonIntegrationTools(services(fakeCraft({ effectcraft: "ready" })));
      await tools.refresh();
      const cut = await tools.perform("artcraft_describe_tool", { app: "effectcraft", tool: "doc_export" });
      const result = cut?.result as { parameters: Array<Record<string, unknown>>; inputSchema: unknown; schemaTooLong: boolean };
      expect(result.schemaTooLong).toBe(true);
      expect(result.inputSchema).toBeNull();
      expect(result.parameters).toHaveLength(20);
      expect(result.parameters[0]).toEqual({ name: "option_0", required: true, type: "string", description: "x".repeat(300) });
    } finally {
      delete LISTINGS.effectcraft;
    }
  });

  test("run one tool in the folder of the call, and give a JSON text as data", async () => {
    const fake = fakeCraft({ photocraft: "ready" });
    const tools = new DaemonIntegrationTools(services(fake));
    await tools.refresh();
    const inspect = await tools.perform("artcraft_call_tool", { app: "photocraft", tool: "doc_inspect" });
    expect(fake.calls).toEqual([{ app: "photocraft", tool: "doc_inspect", arguments: {} }]);
    expect(inspect?.result).toEqual({ app: "photocraft", tool: "doc_inspect", root: FILES, data: { name: "a.psd", layers: 3 } });
    expect(inspect?.action).toMatchObject({ tool: "artcraft_call_tool", ok: true, summary: 'Ran "photocraft.doc_inspect"' });

    // A number in JSON text is not data for a model: the text travels as written.
    expect(
      (await tools.perform("artcraft_call_tool", { app: "photocraft", tool: "doc_open", arguments: { path: "a.psd" }, root: "~/Images" }))?.result,
    ).toEqual({ app: "photocraft", tool: "doc_open", root: FILES, text: "42" });
    expect(fake.calls[1]).toEqual({ app: "photocraft", tool: "doc_open", arguments: { path: "a.psd" }, root: "~/Images" });

    // The arguments are checked before anything leaves.
    expect(await tools.perform("artcraft_call_tool", { app: "photocraft", tool: "doc_save", arguments: "a.psd" })).toMatchObject({
      ok: false,
      result: { error: '"arguments" must be an object, as the description of the tool gives' },
    });
    expect(await tools.perform("artcraft_call_tool", { app: "photocraft" })).toMatchObject({ ok: false, result: { error: '"tool" is required' } });
    expect(fake.calls).toHaveLength(2);
  });

  test("give the path of each image kept, and a line for those that were not", async () => {
    const tools = new DaemonIntegrationTools(services(fakeCraft({ photocraft: "ready" })));
    await tools.refresh();
    const rendered = await tools.perform("artcraft_call_tool", { app: "photocraft", tool: "render_preview", arguments: { max_side: 512 } });
    expect(rendered?.result).toEqual({
      app: "photocraft",
      tool: "render_preview",
      root: FILES,
      text: "Rendered.",
      images: [`${FILES}/results/1.png`, `${FILES}/results/2.png`],
      note: "The tool answered 3 images: 2 were kept, 1 was dropped (4 at most by call).",
    });
  });

  test("say a refusal and a failure in one line", async () => {
    const fake = fakeCraft({ photocraft: "ready" });
    const tools = new DaemonIntegrationTools(services(fake));
    await tools.refresh();
    const refused = await tools.perform("artcraft_call_tool", { app: "photocraft", tool: "boom" });
    expect(refused).toEqual({
      ok: false,
      result: { error: "No document is open." },
      action: { tool: "artcraft_call_tool", ok: false, summary: "No document is open." },
    });
    const outside = await tools.perform("artcraft_call_tool", {
      app: "photocraft",
      tool: "doc_save",
      arguments: { path: "../elsewhere/a.psd" },
    });
    expect(outside).toMatchObject({ ok: false, result: { error: expect.stringContaining("outside the folder of this call") } });
    expect(outside?.action.ok).toBe(false);
    const failed = await tools.perform("artcraft_call_tool", { app: "photocraft", tool: "died" });
    expect(failed).toMatchObject({ ok: false, result: { error: "The helper died." } });
    // A tool no service knows answers nothing.
    expect(await tools.perform("artcraft_paint", { app: "photocraft" })).toBeNull();
  });

  test("ask the service what a tool does, and for the folder of a call, and nothing without it", async () => {
    const fake = fakeCraft({ photocraft: "ready" }, ANSWERS, { "photocraft.doc_save": "write" });
    const tools = new DaemonIntegrationTools(services(fake));
    await tools.refresh();
    expect(await tools.artcraftOperation!("photocraft", "doc_save", { path: "a.psd" })).toBe("write");
    expect(await tools.artcraftOperation!("photocraft", "doc_inspect")).toBeNull();
    expect(fake.operations).toEqual([
      ["photocraft", "doc_save", { path: "a.psd" }],
      ["photocraft", "doc_inspect", undefined],
    ]);
    expect(await tools.artcraftRootFor!(undefined)).toBe(FILES);
    expect(fake.roots).toEqual([undefined]);

    const bare = new DaemonIntegrationTools(services());
    expect(await bare.artcraftOperation!("photocraft", "doc_save")).toBeNull();
    expect(await bare.artcraftRootFor!("~/Images")).toBeNull();
  });
});
