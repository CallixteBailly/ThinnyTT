import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_SETTINGS, craftApp, craftMcpArgs, type CraftApp, type CraftInstallProgress, type ThinnySettings } from "@thinnytt/shared";
import type { McpServerSpec } from "../src/adapters/types";
import type { CraftInstaller } from "../src/artcraft-installer";
import {
  DEFAULT_CRAFT_HOST,
  CraftService,
  craftAppState,
  craftDefaultRoot,
  craftRootFor,
  findCraftBundle,
  findCraftHelper,
  type CraftHost,
  type CraftProbe,
  type CraftServiceOptions,
} from "../src/artcraft";
import type { McpCallOutcome, McpToolDefinition, StdioMcpClient } from "../src/thinny-agent/mcp-client";

const TOOLS: McpToolDefinition[] = [
  { name: "doc_open", description: "Opens a document.", inputSchema: { type: "object", properties: { path: { type: "string" } } } },
  { name: "save", description: "Saves.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false } },
];

/** A client that stands in for a helper: it records what it was asked and answers at once. */
class FakeClient {
  closed = false;
  constructor(
    private readonly log: string[],
    readonly tools: McpToolDefinition[],
    private readonly answer?: (name: string, args: Record<string, unknown>) => McpCallOutcome,
  ) {}

  get serverInfo(): { name: string; version: string } {
    return { name: "fake", version: "9.9.9" };
  }

  get isClosed(): boolean {
    return this.closed;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallOutcome> {
    this.log.push(`call ${name} ${JSON.stringify(args)}`);
    return this.answer ? this.answer(name, args) : { text: "{}", isError: false, images: [] };
  }

  async close(): Promise<void> {
    this.closed = true;
    this.log.push("close");
  }
}

const homes: string[] = [];
afterAll(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true });
});

function makeHome(): { home: string; host: CraftHost } {
  const home = mkdtempSync(join(tmpdir(), "thinnytt-craft-"));
  homes.push(home);
  mkdirSync(join(home, "Applications"), { recursive: true });
  const host: CraftHost = {
    ...DEFAULT_CRAFT_HOST,
    home,
    platform: "darwin",
    pathEnv: `${home}/bin`,
    applicationDirs: [join(home, "Applications")],
  };
  return { home, host };
}

function writeHelper(path: string, run = true): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "#!/bin/sh\nexit 0\n", { mode: run ? 0o755 : 0o644 });
}

interface Rig {
  service: CraftService;
  log: string[];
  starts: McpServerSpec[];
  clients: FakeClient[];
  settings: ThinnySettings;
  advance: (ms: number) => void;
}

function makeRig(
  home: string,
  host: CraftHost,
  settingsPatch: Partial<ThinnySettings> = {},
  startFailsFor: string[] = [],
  installer?: CraftInstaller,
  tools: McpToolDefinition[] = TOOLS,
  answer?: (name: string, args: Record<string, unknown>) => McpCallOutcome,
): Rig {
  const log: string[] = [];
  const starts: McpServerSpec[] = [];
  const clients: FakeClient[] = [];
  let clock = 1_000_000;
  const settings = { ...DEFAULT_SETTINGS, ...settingsPatch };
  const options: CraftServiceOptions = {
    settings: () => settings,
    projectPaths: () => [],
    host,
    installer,
    now: () => clock,
    start: async (spec) => {
      if (startFailsFor.includes(spec.craftApp ?? "")) {
        log.push(`start-fail ${spec.craftApp}`);
        throw new Error(`The MCP server "${spec.name}" could not start: the helper refused.`);
      }
      starts.push(spec);
      log.push(`start ${spec.name}`);
      const client = new FakeClient(log, tools, answer);
      clients.push(client);
      return client as unknown as StdioMcpClient;
    },
  };
  const service = new CraftService(options);
  return { service, log, starts, clients, settings, advance: (ms) => (clock += ms) };
}

describe("where the helper of a Craft app is looked for", () => {
  test("finds nothing on an empty Mac", () => {
    const { host } = makeHome();
    expect(findCraftHelper(craftApp("photocraft")!, {}, host)).toBeNull();
    expect(findCraftBundle(craftApp("photocraft")!, host)).toBeNull();
  });

  test("takes the path of the owner before the folder installed, the bundle, the tools and the PATH", () => {
    const { home, host } = makeHome();
    const app = craftApp("photocraft")!;
    writeHelper(join(home, "bin", "photocraft-cli"));
    expect(findCraftHelper(app, {}, host)).toEqual({ path: join(home, "bin", "photocraft-cli"), source: "path" });
    writeHelper(join(home, "Tools", "photocraft-cli"));
    expect(findCraftHelper(app, {}, host)?.source).toBe("tools");
    writeHelper(join(home, "Applications", "PhotoCraft.app", "Contents", "MacOS", "photocraft-cli"));
    expect(findCraftHelper(app, {}, host)?.source).toBe("bundle");
    writeHelper(join(home, ".thinnytt", "artcraft", "apps", "photocraft", "photocraft-cli-1.0.0-macos-universal", "photocraft-cli"));
    expect(findCraftHelper(app, {}, host)).toEqual({
      path: join(home, ".thinnytt", "artcraft", "apps", "photocraft", "photocraft-cli-1.0.0-macos-universal", "photocraft-cli"),
      source: "installed",
    });
    writeHelper(join(home, "elsewhere", "photocraft-cli"));
    expect(findCraftHelper(app, { photocraft: "~/elsewhere/photocraft-cli" }, host)).toEqual({
      path: join(home, "elsewhere", "photocraft-cli"),
      source: "owner",
    });
  });

  test("skips a folder and a file that cannot be run, and a path of the owner that leads nowhere", () => {
    const { home, host } = makeHome();
    const app = craftApp("pdfcraft")!;
    mkdirSync(join(home, "bin", "pdfcraft-cli"), { recursive: true });
    writeHelper(join(home, "Tools", "pdfcraft-cli"), false);
    expect(findCraftHelper(app, {}, host)).toBeNull();
    writeHelper(join(home, "real", "pdfcraft-cli"));
    expect(findCraftHelper(app, { pdfcraft: join(home, "nope", "pdfcraft-cli") }, host)).toBeNull();
    expect(findCraftHelper(app, {}, host)).toBeNull();
    expect(findCraftHelper(app, { pdfcraft: join(home, "real", "pdfcraft-cli") }, host)?.source).toBe("owner");
  });

  test("finds the bundle of an app and nothing for another", () => {
    const { home, host } = makeHome();
    mkdirSync(join(home, "Applications", "Craft Anything.app"), { recursive: true });
    expect(findCraftBundle(craftApp("craft-anything")!, host)).toBe(join(home, "Applications", "Craft Anything.app"));
    expect(findCraftBundle(craftApp("gridcraft")!, host)).toBeNull();
  });
});

describe("the state of an app on this Mac", () => {
  test("follows what stands and what the handshake said", () => {
    const ok: CraftProbe = { ok: true, version: "1.0.0", tools: 12, checkedAt: 1 };
    const failed: CraftProbe = { ok: false, error: "refused", checkedAt: 1 };
    expect(craftAppState(false, false, null)).toBe("missing");
    expect(craftAppState(false, true, null)).toBe("app_only");
    expect(craftAppState(false, true, failed)).toBe("app_only");
    expect(craftAppState(true, false, null)).toBe("found");
    expect(craftAppState(true, true, null)).toBe("found");
    expect(craftAppState(true, false, ok)).toBe("ready");
    expect(craftAppState(true, true, ok)).toBe("ready");
    expect(craftAppState(true, false, failed)).toBe("failed");
  });
});

describe("the folder of a call", () => {
  test("is the only folder known when none is named, and the folder of the daemon before any", () => {
    const { home, host } = makeHome();
    expect(craftRootFor(undefined, [], [], craftDefaultRoot(home), host)).toBe(craftDefaultRoot(home));
    expect(craftRootFor("", ["/Users/owner/Images"], [], craftDefaultRoot(home), host)).toBe("/Users/owner/Images");
    expect(craftRootFor(undefined, ["/a", "/b"], [], craftDefaultRoot(home), host)).toBe(craftDefaultRoot(home));
    expect(craftRootFor(undefined, [], ["/p"], craftDefaultRoot(home), host)).toBe("/p");
  });

  test("takes a folder named inside one that is allowed, and refuses another", () => {
    const { home, host } = makeHome();
    const base = craftDefaultRoot(home);
    expect(craftRootFor("/Users/owner/Images/2026", ["/Users/owner/Images"], [], base, host)).toBe("/Users/owner/Images/2026");
    expect(craftRootFor("~/Images/2026", ["~"], [], base, host)).toBe(join(home, "Images", "2026"));
    expect(craftRootFor("/Users/owner/Documents/projet/src", [], ["/Users/owner/Documents/projet"], base, host)).toBe(
      "/Users/owner/Documents/projet/src",
    );
    expect(() => craftRootFor("/Users/other", ["/Users/owner"], [], base, host)).toThrow(/outside/);
    expect(() => craftRootFor("/etc", [], [], base, host)).toThrow(/outside/);
    expect(() => craftRootFor("relative", ["/Users/owner"], [], base, host)).toThrow(/absolute/);
  });

  test("always takes the folder of the daemon, named or not: the card of a call keeps it", () => {
    const { home, host } = makeHome();
    const base = craftDefaultRoot(home);
    // No folder is known: the one the daemon lends is taken again when the call is replayed with it.
    expect(craftRootFor(base, [], [], base, host)).toBe(base);
    expect(craftRootFor(join(base, "sub"), [], [], base, host)).toBe(join(base, "sub"));
    // Folders are known: the folder of the daemon stays beside them.
    expect(craftRootFor(base, ["/Users/owner/Images"], [], base, host)).toBe(base);
    // A folder that only starts like it is another folder.
    expect(() => craftRootFor(`${base}-other`, [], [], base, host)).toThrow(/outside/);
  });
});

describe("the helpers the daemon keeps for the chat", () => {
  test("starts one process by app and folder, and keeps its listing ten minutes", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    mkdirSync(join(home, "a"), { recursive: true });
    mkdirSync(join(home, "b"), { recursive: true });
    const rig = makeRig(home, host, { artcraftRoots: [join(home, "a"), join(home, "b")] });
    const root = craftDefaultRoot(home);
    const first = await rig.service.listing("photocraft");
    const second = await rig.service.listing("photocraft");
    expect(first.tools.map((tool) => tool.name)).toEqual(["doc_open", "save"]);
    expect(second.tools).toEqual(first.tools);
    expect(rig.starts).toHaveLength(1);
    expect(rig.starts[0]).toEqual({
      name: "photocraft",
      command: join(home, "Tools", "photocraft-cli"),
      args: craftMcpArgs(craftApp("photocraft")!, root),
      craftApp: "photocraft",
    });

    await rig.service.call({ app: "photocraft", tool: "doc_open", arguments: { path: "a.png" } });
    expect(rig.starts).toHaveLength(1);
    expect(rig.log).toContain(`call doc_open ${JSON.stringify({ path: join(root, "a.png") })}`);

    // The listing is kept whatever the folder asked: a call on another folder starts a second helper.
    await rig.service.listing("photocraft", join(home, "a"));
    expect(rig.starts).toHaveLength(1);
    await rig.service.call({ app: "photocraft", tool: "save", arguments: {}, root: "~/a" });
    expect(rig.starts).toHaveLength(2);
    expect(rig.starts[1].args).toContain(join(home, "a"));
    await rig.service.stop();
  });

  test("ends a server five minutes after its last call, and starts it again at the next one", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    const rig = makeRig(home, host);
    await rig.service.call({ app: "photocraft", tool: "save", arguments: {} });
    rig.advance(4 * 60_000);
    await rig.service.sweep();
    expect(rig.log).not.toContain("close");
    rig.advance(60_001);
    await rig.service.sweep();
    expect(rig.log.filter((line) => line === "close")).toHaveLength(1);
    await rig.service.call({ app: "photocraft", tool: "save", arguments: {} });
    expect(rig.starts).toHaveLength(2);
    await rig.service.stop();
  });

  test("keeps eight servers at most and ends the one used least recently", async () => {
    const { home, host } = makeHome();
    const ids = ["photocraft", "vectorcraft", "pdfcraft", "wordcraft", "deckcraft", "cadcraft", "figcraft", "designcraft", "effectcraft"];
    for (const id of ids) writeHelper(join(home, "Tools", `${id}-cli`));
    const rig = makeRig(home, host);
    for (const id of ids.slice(0, 8)) {
      await rig.service.call({ app: id, tool: "save", arguments: {} });
      rig.advance(1000);
    }
    expect(rig.log).not.toContain("close");
    await rig.service.call({ app: "effectcraft", tool: "save", arguments: {} });
    expect(rig.starts).toHaveLength(9);
    expect(rig.log.filter((line) => line === "close")).toHaveLength(1);
    expect(rig.clients[0].closed).toBe(true);
    expect(rig.clients[1].closed).toBe(false);
    await rig.service.stop();
    expect(rig.log.filter((line) => line === "close")).toHaveLength(9);
  });

  test("does not try a start that failed again before thirty seconds", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    const rig = makeRig(home, host, {}, ["photocraft"]);
    const first = await rig.service.call({ app: "photocraft", tool: "save", arguments: {} });
    const second = await rig.service.call({ app: "photocraft", tool: "save", arguments: {} });
    expect(first).toMatchObject({ ok: false, code: "server_failed" });
    expect(second).toMatchObject({ ok: false, code: "server_failed" });
    expect(rig.log.filter((line) => line === "start-fail photocraft")).toHaveLength(1);
    rig.advance(30_001);
    await rig.service.call({ app: "photocraft", tool: "save", arguments: {} });
    expect(rig.log.filter((line) => line === "start-fail photocraft")).toHaveLength(2);
    await rig.service.stop();
  });

  test("refuses a path outside the folder before anything is sent, and sends the others absolute", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "gridcraft-cli"));
    const rig = makeRig(home, host, { artcraftRoots: [join(home, "projets")] });
    mkdirSync(join(home, "projets", "documents"), { recursive: true });
    const outside = await rig.service.call({ app: "gridcraft", tool: "save_workbook", arguments: { path: "/tmp/thinnytt-escape.xlsx" } });
    expect(outside).toMatchObject({ ok: false, code: "path_outside" });
    expect(rig.starts).toHaveLength(0);
    const sneaky = await rig.service.call({ app: "gridcraft", tool: "save_workbook", arguments: { nested: { out: "../../etc/hosts" } } });
    expect(sneaky).toMatchObject({ ok: false, code: "path_outside" });
    expect(rig.starts).toHaveLength(0);

    const inside = await rig.service.call({ app: "gridcraft", tool: "save_workbook", arguments: { path: "documents/compte.xlsx" } });
    expect(inside).toMatchObject({ ok: true, root: join(home, "projets") });
    expect(rig.log).toContain(`call save_workbook ${JSON.stringify({ path: join(home, "projets", "documents", "compte.xlsx") })}`);
    await rig.service.stop();
  });

  test("refuses a folder outside those the owner allowed, and a helper that is not there", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    const rig = makeRig(home, host, { artcraftRoots: [join(home, "projets")] });
    mkdirSync(join(home, "projets"), { recursive: true });
    const refused = await rig.service.call({ app: "photocraft", tool: "save", arguments: {}, root: "/etc" });
    expect(refused).toMatchObject({ ok: false, code: "root_refused" });
    const nowhere = await rig.service.call({ app: "photocraft", tool: "save", arguments: {}, root: join(home, "projets", "gone") });
    expect(nowhere).toMatchObject({ ok: false, code: "root_missing" });
    const absent = await rig.service.call({ app: "vectorcraft", tool: "save", arguments: {} });
    expect(absent).toMatchObject({ ok: false, code: "no_helper" });
    const unknown = await rig.service.call({ app: "photoshop", tool: "x", arguments: {} });
    expect(unknown).toMatchObject({ ok: false, code: "no_app" });
    const notAnObject = await rig.service.call({ app: "photocraft", tool: "save", arguments: ["a"] });
    expect(notAnObject).toMatchObject({ ok: false, code: "bad_arguments" });
    expect(rig.starts).toHaveLength(0);
    await rig.service.stop();
  });

  test("says a tool that answered an error, and a server that died", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    const log: string[] = [];
    const service = new CraftService({
      settings: () => DEFAULT_SETTINGS,
      projectPaths: () => [],
      host,
      start: async () => new FakeClient(log, TOOLS, () => ({ text: "Error: the document is locked", isError: true })) as unknown as StdioMcpClient,
    });
    const failed = await service.call({ app: "photocraft", tool: "save", arguments: {} });
    expect(failed).toMatchObject({ ok: false, code: "tool_failed", error: "Error: the document is locked" });
    await service.stop();

    const service2 = new CraftService({
      settings: () => DEFAULT_SETTINGS,
      projectPaths: () => [],
      host,
      start: async () =>
        new FakeClient(log, TOOLS, () => {
          throw new Error('The tool "save" of the MCP server "photocraft" failed: the server was closed.');
        }) as unknown as StdioMcpClient,
    });
    const dead = await service2.call({ app: "photocraft", tool: "save", arguments: {} });
    expect(dead).toMatchObject({ ok: false, code: "server_failed" });
    await service2.stop();
  });

  test("says of a tool what the helper says of it, and of an unannotated one what its name and arguments say", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    const schema = (properties: Record<string, unknown>) => ({ type: "object", properties });
    const rig = makeRig(home, host, {}, [], undefined, [
      { name: "doc_inspect", description: "", inputSchema: schema({}), annotations: { readOnlyHint: true, destructiveHint: false } },
      { name: "page_delete", description: "", inputSchema: schema({}), annotations: { readOnlyHint: false, destructiveHint: true } },
      { name: "render", description: "", inputSchema: schema({ path: { type: "string" } }) },
      { name: "export_preview", description: "", inputSchema: schema({}), annotations: { readOnlyHint: true } },
      { name: "list_commands", description: "", inputSchema: schema({}) },
    ]);
    expect(await rig.service.operation("photocraft", "doc_inspect")).toBe("read");
    expect(await rig.service.operation("photocraft", "page_delete")).toBe("destructive");
    // The helper publishes nothing: the name decides, and a path in the schema of the tool or in
    // the call says a file will be written.
    expect(await rig.service.operation("photocraft", "render")).toBe("write");
    expect(await rig.service.operation("photocraft", "list_commands")).toBe("read");
    expect(await rig.service.operation("photocraft", "export_preview")).toBe("read");
    expect(await rig.service.operation("photocraft", "export_preview", { out: "preview.png" })).toBe("write");
    expect(await rig.service.operation("photocraft", "list_commands", { path: "x" })).toBe("read");
    // A tool the helper does not list, an app unknown, an app without a helper: nothing is said.
    expect(await rig.service.operation("photocraft", "nope")).toBeNull();
    expect(await rig.service.operation("photoshop", "doc_inspect")).toBeNull();
    expect(await rig.service.operation("vectorcraft", "doc_inspect")).toBeNull();
    expect(rig.starts).toHaveLength(1);
    await rig.service.stop();
  });

  test("says before a call what folder it will run in, or nothing when none can be taken", () => {
    const { home, host } = makeHome();
    const rig = makeRig(home, host);
    expect(rig.service.rootFor(undefined)).toBe(craftDefaultRoot(home));
    mkdirSync(join(home, "Images"), { recursive: true });
    mkdirSync(join(home, "Images", "2026"), { recursive: true });
    rig.settings.artcraftRoots = [join(home, "Images")];
    expect(rig.service.rootFor(undefined)).toBe(join(home, "Images"));
    expect(rig.service.rootFor("~/Images/2026")).toBe(join(home, "Images", "2026"));
    expect(rig.service.rootFor("/etc")).toBeNull();
    expect(rig.service.rootFor(join(home, "Images", "gone"))).toBeNull();
    expect(rig.service.rootFor("relative")).toBeNull();
    // The same answer with its cause, for the assistant that refuses a call before its card.
    expect(rig.service.rootOrRefusal("~/Images/2026")).toEqual({ root: join(home, "Images", "2026") });
    expect(rig.service.rootOrRefusal("/etc")).toEqual({
      error: 'The folder "/etc" is outside the folders ArtCraft may touch here: name a folder of the settings, a folder of a project, or a folder inside one.',
    });
    expect(rig.service.rootOrRefusal(join(home, "Images", "gone"))).toEqual({ error: `The folder "${join(home, "Images", "gone")}" does not stand on this disk.` });
    expect(rig.service.rootOrRefusal("relative")).toEqual({ error: "The folder must be absolute or start with ~." });
  });

  test("keeps the images a tool answered under results, four at most, and says how many were dropped", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    const png = Buffer.from("png-bytes").toString("base64");
    const rig = makeRig(
      home,
      host,
      {},
      [],
      undefined,
      TOOLS,
      () => ({
        text: "Rendered.",
        isError: false,
        images: [
          { mimeType: "image/png", data: png },
          { mimeType: "image/png", data: png },
          { mimeType: "image/jpeg", data: png },
          // Not a raster image: kept under a name nothing opens as a page.
          { mimeType: "image/svg+xml", data: png },
          { mimeType: "image/png", data: png },
          // A sixth which is no image data, and a fifth the cap leaves out.
          { mimeType: "image/png", data: "not base64!" },
        ],
      }),
    );
    const result = await rig.service.call({ app: "photocraft", tool: "save", arguments: {} });
    if (!result.ok) throw new Error(result.error);
    expect(result.imagesDropped).toBe(2);
    expect(result.images).toHaveLength(4);
    const results = join(home, ".thinnytt", "artcraft", "results");
    for (const [index, path] of result.images.entries()) {
      expect(path.startsWith(`${results}/`)).toBe(true);
      expect(path.endsWith(index === 2 ? ".jpg" : index === 3 ? ".bin" : ".png")).toBe(true);
      expect(readFileSync(path).toString()).toBe("png-bytes");
    }
    expect(new Set(result.images).size).toBe(4);

    // The images of three days ago go when others are written.
    rig.advance(10 * 86_400_000);
    const old = join(results, "old.png");
    writeFileSync(old, "old");
    const past = new Date(1_000_000 + 10 * 86_400_000 - 4 * 86_400_000);
    utimesSync(old, past, past);
    const again = await rig.service.call({ app: "photocraft", tool: "save", arguments: {} });
    if (!again.ok) throw new Error(again.error);
    expect(again.images).toHaveLength(4);
    expect(existsSync(old)).toBe(false);
    await rig.service.stop();
  });
});

describe("the state of the apps as the page reads it", () => {
  test("says missing, found, ready after a handshake, and failed when the handshake is refused", async () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    writeHelper(join(home, "Tools", "vectorcraft-cli"));
    mkdirSync(join(home, "Applications", "PdfCraft.app"), { recursive: true });
    const rig = makeRig(home, host, {}, ["vectorcraft"]);
    const before = rig.service.status();
    expect(before.apps).toHaveLength(18);
    expect(before.supported).toBe(true);
    const row = (id: string) => rig.service.status().apps.find((app) => app.id === id)!;
    expect(row("photocraft")).toMatchObject({
      state: "found",
      helper: join(home, "Tools", "photocraft-cli"),
      helperSource: "tools",
      tools: null,
      version: null,
    });
    expect(row("pdfcraft")).toMatchObject({ state: "app_only", bundle: join(home, "Applications", "PdfCraft.app") });
    expect(row("gridcraft")).toMatchObject({ state: "missing", bundle: null, helper: null });

    const verified = await rig.service.verify("photocraft");
    expect(verified).toMatchObject({ state: "ready", version: "9.9.9", tools: 2 });
    expect(row("photocraft").state).toBe("ready");
    expect(rig.service.status().readyCount).toBe(1);

    const failed = await rig.service.verify("vectorcraft");
    expect(failed).toMatchObject({ state: "failed" });
    expect(failed?.error).toContain("refused");

    expect(await rig.service.verify("photoshop")).toBeNull();
    expect(await rig.service.verify("gridcraft")).toMatchObject({ state: "missing" });
    expect(rig.starts).toHaveLength(1);
    await rig.service.stop();
  });
});

describe("an install of a helper, started from a click", () => {
  interface InstallerRig {
    installer: CraftInstaller;
    removed: string[];
    installed: string[];
    finish: () => void;
  }

  /** Stands in for the installer: writes the helper where the installer puts it, or fails with a code. */
  function fakeInstaller(home: string, behaviour: { fail?: string; slow?: boolean } = {}): InstallerRig {
    const removed: string[] = [];
    const installed: string[] = [];
    let finish = (): void => undefined;
    const helperOf = (app: CraftApp): string =>
      join(home, ".thinnytt", "artcraft", "apps", app.id, "photocraft-cli-1.2.3-macos-universal", `${app.id}-cli`);
    const installer = {
      install: async (app: CraftApp, onProgress: (progress: CraftInstallProgress) => void) => {
        onProgress({ phase: "download", received: 5, total: 10 });
        if (behaviour.slow) await new Promise<void>((resolve) => (finish = resolve));
        if (behaviour.fail) throw Object.assign(new Error(behaviour.fail), { code: "checksum_mismatch", name: "CraftInstallError" });
        installed.push(app.id);
        writeHelper(helperOf(app));
        return { path: helperOf(app), version: "1.2.3" };
      },
      remove: async (id: string) => {
        removed.push(id);
        rmSync(join(home, ".thinnytt", "artcraft", "apps", id), { recursive: true, force: true });
        return true;
      },
    } as unknown as CraftInstaller;
    return { installer, removed, installed, finish: () => finish() };
  }

  test("is read in flight on the row, then ready with its handshake once it stands", async () => {
    const { home, host } = makeHome();
    const fake = fakeInstaller(home, { slow: true });
    const rig = makeRig(home, host, {}, [], fake.installer);
    const started = rig.service.install("photocraft");
    expect(started).toMatchObject({ state: "missing", install: { phase: "resolve", received: 0, total: null } });
    // A second click on an install in flight starts nothing.
    expect(rig.service.install("photocraft")?.install).toHaveProperty("received");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(rig.service.status().apps.find((app) => app.id === "photocraft")?.install).toEqual({ phase: "download", received: 5, total: 10 });
    expect(fake.installed).toEqual([]);

    fake.finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const done = rig.service.status().apps.find((app) => app.id === "photocraft")!;
    expect(done).toMatchObject({ state: "ready", installed: true, helperSource: "installed", tools: 2, install: { phase: "done" } });
    expect(rig.starts).toHaveLength(1);
    expect(rig.service.install("photoshop")).toBeNull();
    await rig.service.stop();
  });

  test("says why it stopped, and installs nothing", async () => {
    const { home, host } = makeHome();
    const fake = fakeInstaller(home, { fail: "The archive does not match the checksum its release publishes." });
    const rig = makeRig(home, host, {}, [], fake.installer);
    rig.service.install("photocraft");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rig.service.status().apps.find((app) => app.id === "photocraft")).toMatchObject({
      state: "missing",
      install: { phase: "failed", code: "checksum_mismatch", error: "The archive does not match the checksum its release publishes." },
    });
    expect(fake.installed).toEqual([]);
    expect(rig.starts).toHaveLength(0);
    await rig.service.stop();
  });

  test("is refused at once on another system", async () => {
    const { home, host } = makeHome();
    const fake = fakeInstaller(home);
    const rig = makeRig(home, { ...host, platform: "linux" }, {}, [], fake.installer);
    expect(rig.service.status().supported).toBe(false);
    expect(rig.service.install("photocraft")?.install).toMatchObject({ phase: "failed", code: "not_macos" });
    expect(fake.installed).toEqual([]);
    await rig.service.stop();
  });

  test("removes the helper ThinnyTT installed and nothing else", async () => {
    const { home, host } = makeHome();
    const fake = fakeInstaller(home);
    const rig = makeRig(home, host, {}, [], fake.installer);
    rig.service.install("photocraft");
    await new Promise((resolve) => setTimeout(resolve, 20));
    writeHelper(join(home, "Tools", "vectorcraft-cli"));
    const gone = await rig.service.remove("photocraft");
    expect(gone).toMatchObject({ state: "missing", install: null, helper: null });
    expect(fake.removed).toEqual(["photocraft"]);
    expect(await rig.service.remove("vectorcraft")).toMatchObject({ state: "found", helperSource: "tools" });
    expect(fake.removed).toEqual(["photocraft", "vectorcraft"]);
    expect(await rig.service.remove("photoshop")).toBeNull();
    await rig.service.stop();
  });
});

describe("the servers a turn of the built-in agent carries", () => {
  test("are those of the setting whose helper stands, started in the folder of the session", () => {
    const { home, host } = makeHome();
    writeHelper(join(home, "Tools", "photocraft-cli"));
    const rig = makeRig(home, host, { artcraftForAgents: ["photocraft", "pdfcraft", "vectorcraft"] });
    const cwd = join(home, "projets", "site");
    mkdirSync(cwd, { recursive: true });
    expect(rig.service.sessionSpecs(cwd)).toEqual([
      { name: "photocraft", command: join(home, "Tools", "photocraft-cli"), args: craftMcpArgs(craftApp("photocraft")!, cwd), craftApp: "photocraft" },
    ]);
    expect(makeRig(home, host).service.sessionSpecs(cwd)).toEqual([]);
    // A folder that stands nowhere carries no helper: the session would only get a refusal.
    expect(rig.service.sessionSpecs(join(home, "gone"))).toEqual([]);
  });
});
