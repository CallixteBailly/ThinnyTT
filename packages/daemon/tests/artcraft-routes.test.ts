/**
 * The routes of ArtCraft through the daemon: the status the page Plugins reads, an install
 * started then read in flight then done then removed, the handshake of a helper, the opening of
 * an app, an id unknown, and what the assistant is lent once a helper stands. The helpers are
 * the fake server of the tests under a shebang of Bun, written where the installer puts them or
 * where the owner says one stands: the daemon finds them and starts them as it would the real
 * ones. Each carries a marker on its command line, so a process left behind is seen.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  ARTCRAFT_CALL_TOOL,
  ARTCRAFT_DESCRIBE_TOOL,
  ARTCRAFT_FIND_TOOLS,
  ARTCRAFT_GATE_TEXT,
  ARTCRAFT_LIST_APPS,
  CRAFT_APPS,
  DEFAULT_CAPABILITIES,
  craftApp,
  type AgentType,
  type CraftApp,
  type CraftInstallProgress,
} from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { DEFAULT_CRAFT_HOST, craftDefaultRoot, type CraftHelperInstaller, type CraftHost } from "../src/artcraft";
import { memoryConnectorStores } from "../src/connectors";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

/** Writes down each order and answers with a fixed text. */
class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect() {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const outputText = `Done: ${opts.prompt}`;
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: "native-1", outputText, summary: outputText }),
    };
  }
}

const FAKE_SERVER = join(import.meta.dir, "support", "fakeMcpServer.ts");
const ROUTE = "/api/connectors/artcraft";
/** The four tools of discovery, in the order the assistant receives them. */
const CRAFT_TOOLS = [ARTCRAFT_LIST_APPS, ARTCRAFT_FIND_TOOLS, ARTCRAFT_DESCRIBE_TOOL, ARTCRAFT_CALL_TOOL];

/** A helper on the disk: the fake server under a shebang of Bun, its marker and its mode on the command line. */
function writeHelper(path: string, marker: string, mode: "craft" | "die" = "craft"): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      "#!/usr/bin/env bun",
      `process.argv.splice(2, 0, ${JSON.stringify(marker)}, ${JSON.stringify(mode)});`,
      `await import(${JSON.stringify(FAKE_SERVER)});`,
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
}

/** A home of its own for the daemon of a test: its folder of applications, its PATH, nothing of this Mac. */
function makeHome(): { home: string; host: CraftHost } {
  const home = mkdtempSync(join(tmpdir(), "thinnytt-craft-routes-"));
  mkdirSync(join(home, "Applications"), { recursive: true });
  return {
    home,
    host: { ...DEFAULT_CRAFT_HOST, home, platform: "darwin", pathEnv: `${home}/bin`, applicationDirs: [join(home, "Applications")] },
  };
}

/**
 * Stands in for the installer: it tells its phases, writes the helper where the installer puts
 * it, and removes that folder alone.
 */
function fakeInstaller(home: string, marker: string) {
  const installed: string[] = [];
  const removed: string[] = [];
  let gate: Promise<void> = Promise.resolve();
  let letGo = (): void => undefined;
  const helperOf = (app: CraftApp): string =>
    join(home, ".thinnytt", "artcraft", "apps", app.id, "1.2.3-macos-universal", `${app.id}-cli`);
  const installer: CraftHelperInstaller = {
    install: async (app, onProgress = () => undefined) => {
      onProgress({ phase: "download", received: 4_096, total: 8_192 });
      await gate;
      writeHelper(helperOf(app), marker);
      installed.push(app.id);
      onProgress({ phase: "check", received: 8_192, total: 8_192 });
      return { path: helperOf(app), version: "1.2.3" };
    },
    remove: async (id) => {
      removed.push(id);
      rmSync(join(home, ".thinnytt", "artcraft", "apps", id), { recursive: true, force: true });
      return true;
    },
  };
  return {
    installer,
    installed,
    removed,
    helperOf,
    /** Holds the installs to come in their phase of download until `letGo` is called. */
    hold: (): void => {
      gate = new Promise<void>((resolve) => (letGo = resolve));
    },
    letGo: (): void => letGo(),
  };
}

type Status = { apps: Array<Record<string, any>>; [key: string]: any };

const tempParents: string[] = [];
const markers: string[] = [];
let orchestrator: ThinnyOrchestrator | null = null;
let handle: DaemonServerHandle | null = null;
let ttsMade: TtsEngineFixture | null = null;

/** A marker no other process of the machine carries. */
function markerOf(kind: string): string {
  const marker = `artcraft-routes-${kind}-${process.pid}-${Date.now().toString(36)}`;
  markers.push(marker);
  return marker;
}

/** True when no process carrying the marker stands. */
function noProcessLeft(marker: string): boolean {
  return Bun.spawnSync(["pgrep", "-f", marker]).stdout.toString().trim().length === 0;
}

interface CraftOptions {
  host: CraftHost;
  installer: CraftHelperInstaller;
  open: (bundle: string) => Promise<void>;
}

async function start(craft?: CraftOptions): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "thinny-artcraft-routes-"));
  tempParents.push(dir);
  const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
  // The adapters are replaced: left real, the discovery would read the sessions of this Mac.
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: {
      claude: new RecordingAdapter("claude"),
      zcode: new RecordingAdapter("zcode"),
      hermes: new RecordingAdapter("hermes"),
    },
  });
  await orchestrator.init();
  // The assistant answers by its command router here: no model is called.
  db.updateSettings({ assistantProvider: "deterministic", language: "fr" });
  ttsMade = makeTtsEngine();
  handle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    orchestrator,
    connectorStores: memoryConnectorStores(),
    tts: ttsMade.engine,
    craftHost: craft?.host,
    craftInstaller: craft?.installer,
    craftOpen: craft?.open,
  });
  await Bun.sleep(60);
}

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
  if (ttsMade) {
    await ttsMade.engine.stop();
    ttsMade.cleanup();
    ttsMade = null;
  }
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempParents.length > 0) {
    rmSync(tempParents.pop()!, { recursive: true, force: true });
  }
  // No helper the daemon started stands any more.
  for (const marker of markers.splice(0)) expect(noProcessLeft(marker)).toBe(true);
});

const call = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${handle!.baseUrl}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${handle!.token}`, "Content-Type": "application/json" },
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};
const post = (path: string) => call(path, { method: "POST", body: "{}" });
const appRoute = (id: string, action: string) => `${ROUTE}/apps/${id}/${action}`;
const status = async (): Promise<Status> => (await call(ROUTE)).body as Status;
const row = (body: Status, id: string): Record<string, any> => body.apps.find((app) => app.id === id)!;
const offered = (): string[] => handle!.assistant.integrations!.schemas().map((tool) => tool.name);
const craftOffered = (): string[] => offered().filter((name) => name.startsWith("artcraft_"));

/** Waits until the status of ArtCraft says what the test waits for. */
async function untilStatus(says: (body: Status) => boolean): Promise<Status> {
  for (let tries = 0; tries < 300; tries += 1) {
    const body = await status();
    if (says(body)) return body;
    await Bun.sleep(20);
  }
  throw new Error("the status of ArtCraft did not say what the test waits for");
}

/** Waits until the assistant is lent, or no longer lent, the tools of ArtCraft. */
async function untilOffered(lent: boolean): Promise<void> {
  for (let tries = 0; tries < 150 && (craftOffered().length > 0) !== lent; tries += 1) await Bun.sleep(20);
  expect(craftOffered().length > 0).toBe(lent);
}

describe("the routes of ArtCraft through the daemon", () => {
  test("answers the owner alone, with eighteen rows on a home of its own", async () => {
    await start();
    expect((await fetch(`${handle!.baseUrl}${ROUTE}`)).status).toBe(401);

    const body = await status();
    expect(body.apps).toHaveLength(18);
    expect(body.apps.map((app) => app.id)).toEqual(CRAFT_APPS.map((app) => app.id));
    // The installer, the bundle of an app and its opening are for macOS alone: on another system
    // the status says so, and everything else here stands all the same.
    expect(body.supported).toBe(process.platform === "darwin");
    expect(body.readyCount).toBe(0);
    expect(body.roots).toEqual([]);
    expect(body.forAgents).toEqual([]);
    expect(body.mutatingAllowed).toBe(false);
    // An isolated daemon (a test, a copy of a base) looks at a home of its own: it finds none of
    // the apps and the helpers of this Mac, and lends a folder under a temporary one.
    expect(body.defaultRoot.startsWith(tmpdir())).toBe(true);
    expect(body.defaultRoot).not.toContain(DEFAULT_CRAFT_HOST.home);
    for (const app of body.apps) {
      expect(app).toMatchObject({ state: "missing", helper: null, bundle: null, install: null, version: null, tools: null, error: null });
    }
    expect(offered()).toEqual(["vault_list", "vault_fill"]);
    // It installs nothing: no installer stands in an isolated daemon.
    expect(await post(appRoute("photocraft", "install"))).toMatchObject({
      status: 200,
      body: { id: "photocraft", state: "missing", install: null },
    });
    expect((await call(ROUTE, { method: "POST", body: "{}" })).status).toBe(405);
    // The home it made goes with it.
    const ownHome = join(body.defaultRoot, "..", "..", "..");
    expect(existsSync(ownHome)).toBe(true);
    await handle!.stop();
    handle = null;
    expect(existsSync(ownHome)).toBe(false);
  });

  test("reads at once a path of a helper given in the settings, and lends the tools from then on", async () => {
    const { home, host } = makeHome();
    tempParents.push(home);
    const helper = join(home, "Elsewhere", "photocraft-cli");
    writeHelper(helper, markerOf("given"));
    const fake = fakeInstaller(home, markerOf("never-written"));
    await start({ host, installer: fake.installer, open: async () => undefined });
    expect(craftOffered()).toEqual([]);

    const patched = await call("/api/settings", { method: "PATCH", body: JSON.stringify({ artcraftCliPaths: { photocraft: helper } }) });
    expect(patched.status).toBe(200);
    expect(row(await status(), "photocraft")).toMatchObject({ state: "found", helper, helperSource: "owner" });
    // Without waiting for the reading of every five minutes.
    expect(craftOffered()).toEqual(CRAFT_TOOLS);

    // The path goes: nothing is lent any more, and the file of the owner stays.
    expect((await call("/api/settings", { method: "PATCH", body: JSON.stringify({ artcraftCliPaths: {} }) })).status).toBe(200);
    expect(row(await status(), "photocraft")).toMatchObject({ state: "missing", helper: null });
    expect(craftOffered()).toEqual([]);
    expect(existsSync(helper)).toBe(true);
    expect(fake.removed).toEqual([]);
  });

  test("says where each app stands, asks a helper its handshake, and keeps what is the owner's", async () => {
    const { home, host } = makeHome();
    tempParents.push(home);
    // The app alone, in the folder of the applications.
    mkdirSync(join(home, "Applications", "PdfCraft.app", "Contents"), { recursive: true });
    writeFileSync(join(home, "Applications", "PdfCraft.app", "Contents", "Info.plist"), "<plist/>\n");
    // A helper the owner placed in their folder of tools, and one inside a bundle that dies at its start.
    const given = join(home, "Tools", "vectorcraft-cli");
    writeHelper(given, markerOf("given"));
    const dying = join(home, "Applications", "GridCraft.app", "Contents", "MacOS", "gridcraft-cli");
    writeHelper(dying, markerOf("die"), "die");
    const fake = fakeInstaller(home, markerOf("never-written"));
    await start({ host, installer: fake.installer, open: async () => undefined });

    const before = await status();
    expect(row(before, "pdfcraft")).toMatchObject({ state: "app_only", bundle: join(home, "Applications", "PdfCraft.app"), helper: null });
    expect(row(before, "vectorcraft")).toMatchObject({ state: "found", helper: given, helperSource: "tools", version: null, tools: null });
    expect(row(before, "gridcraft")).toMatchObject({ state: "found", helper: dying, helperSource: "bundle" });
    expect(row(before, "wordcraft")).toMatchObject({ state: "missing" });
    expect(before.readyCount).toBe(0);
    // A helper that stands lends the four tools, ready or not: its handshake is asked at the first call.
    await untilOffered(true);
    expect(craftOffered()).toEqual(CRAFT_TOOLS);

    // The handshake: asked once, the row says ready with what the helper told.
    expect(await post(appRoute("vectorcraft", "verify"))).toMatchObject({
      status: 200,
      body: { id: "vectorcraft", state: "ready", helperSource: "tools", version: "1.0.0", tools: 5 },
    });
    expect((await status()).readyCount).toBe(1);
    // A helper that dies at its start is refused, and the row keeps the cause.
    const refused = await post(appRoute("gridcraft", "verify"));
    expect(refused.status).toBe(200);
    expect(refused.body.state).toBe("failed");
    expect(typeof refused.body.error).toBe("string");
    expect(refused.body.error.length).toBeGreaterThan(0);

    // The path of the owner, the folders and the two switches travel through the settings; what is
    // not an app of the catalog, or not a folder, is left out.
    const patched = await call("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({
        artcraftCliPaths: { wordcraft: given, photoshop: given },
        artcraftRoots: [join(home, "Images"), "relative", "/"],
        artcraftForAgents: ["vectorcraft", "photoshop", "vectorcraft"],
        artcraftMutatingAllowed: true,
      }),
    });
    expect(patched.status).toBe(200);
    const after = await status();
    expect(after.roots).toEqual([join(home, "Images")]);
    expect(after.forAgents).toEqual(["vectorcraft"]);
    expect(after.mutatingAllowed).toBe(true);
    expect(row(after, "wordcraft")).toMatchObject({ state: "found", helper: given, helperSource: "owner" });

    // The removal takes what ThinnyTT installed, and nothing the owner placed.
    expect(await call(appRoute("vectorcraft", "install"), { method: "DELETE" })).toMatchObject({
      status: 200,
      body: { id: "vectorcraft", state: "found", helper: given, helperSource: "tools", installed: false },
    });
    expect(existsSync(given)).toBe(true);
    expect(fake.removed).toEqual(["vectorcraft"]);
    expect(craftOffered()).toEqual(CRAFT_TOOLS);
  });

  test("starts an install, reads it in flight, then ready with its handshake, then removes it", async () => {
    const marker = markerOf("install");
    const { home, host } = makeHome();
    tempParents.push(home);
    const fake = fakeInstaller(home, marker);
    await start({ host, installer: fake.installer, open: async () => undefined });

    fake.hold();
    expect(await post(appRoute("photocraft", "install"))).toMatchObject({
      status: 200,
      body: { id: "photocraft", state: "missing", installed: false, install: { phase: "resolve", received: 0, total: null } },
    });
    expect(row(await status(), "photocraft").install).toEqual({ phase: "download", received: 4_096, total: 8_192 });
    // A second click on an install in flight starts nothing: it answers the row as it stands.
    expect((await post(appRoute("photocraft", "install"))).body.install).toEqual({ phase: "download", received: 4_096, total: 8_192 });
    expect(fake.installed).toEqual([]);
    expect(craftOffered()).toEqual([]);

    fake.letGo();
    const done = await untilStatus((body) => row(body, "photocraft").install?.phase === "done");
    const helper = fake.helperOf(craftApp("photocraft")!);
    expect(row(done, "photocraft")).toMatchObject({
      state: "ready",
      installed: true,
      helperSource: "installed",
      helper,
      version: "1.0.0",
      tools: 5,
      install: { phase: "done", version: "1.0.0" },
    });
    expect(done.readyCount).toBe(1);
    expect(fake.installed).toEqual(["photocraft"]);
    expect(row(done, "vectorcraft")).toMatchObject({ state: "missing", install: null });

    // The assistant is lent the four tools of discovery from then on.
    await untilOffered(true);
    expect(craftOffered()).toEqual(CRAFT_TOOLS);
    // A route of the settings is never a tool: the assistant neither installs nor opens an app.
    for (const name of offered()) expect(name.startsWith(ROUTE)).toBe(false);
    for (const action of ["install", "remove", "verify", "open"]) {
      expect(craftOffered()).not.toContain(`artcraft_${action}`);
    }

    // Through the real helper: a tool that modifies waits for the owner, and its card says what will run.
    expect(await handle!.assistant.executeTool(ARTCRAFT_CALL_TOOL, { app: "photocraft", tool: "doc_save", arguments: { path: "out.psd" } })).toMatchObject({
      ok: true,
      result: { waiting: true, rule: ARTCRAFT_GATE_TEXT },
    });
    expect(handle!.assistant.getPendingProposal()).toMatchObject({
      kind: "tool",
      title: "artcraft_call_tool: photocraft.doc_save",
      ruleText: ARTCRAFT_GATE_TEXT,
      artcraftOperation: "write",
      // No folder was named and none is known: the card says the one the service will take.
      artcraftCall: { app: "photocraft", tool: "doc_save", root: craftDefaultRoot(home), input: { path: "out.psd" } },
    });
    expect(existsSync(join(craftDefaultRoot(home), "out.psd"))).toBe(false);
    // The owner says yes: the tool runs once, in the folder of the daemon.
    const reply = await handle!.assistant.settlePendingProposal(handle!.assistant.getPendingProposal()!.id, true, "fr");
    expect(reply?.actions.map((action) => [action.tool, action.ok])).toEqual([[ARTCRAFT_CALL_TOOL, true]]);
    expect(handle!.assistant.getPendingProposal()).toBeNull();
    // A tool that reads runs at once.
    expect(await handle!.assistant.executeTool(ARTCRAFT_CALL_TOOL, { app: "photocraft", tool: "doc_inspect" })).toMatchObject({
      ok: true,
      result: { app: "photocraft", tool: "doc_inspect", root: craftDefaultRoot(home), text: "doc_inspect ok" },
    });
    // A folder the service refuses is refused at once: no card asks the owner to confirm a call that cannot run.
    const outside = await handle!.assistant.executeTool(ARTCRAFT_CALL_TOOL, { app: "photocraft", tool: "doc_save", arguments: { path: "out.psd" }, root: "/Library" });
    expect(outside).toMatchObject({ ok: false });
    expect(JSON.stringify(outside.result)).toContain("outside the folders ArtCraft may touch here");
    expect(handle!.assistant.getPendingProposal()).toBeNull();
    const nowhere = join(home, "Images");
    await call("/api/settings", { method: "PATCH", body: JSON.stringify({ artcraftRoots: [nowhere] }) });
    expect(await handle!.assistant.executeTool(ARTCRAFT_CALL_TOOL, { app: "photocraft", tool: "doc_inspect", root: nowhere })).toMatchObject({
      ok: false,
      result: { error: `The folder "${nowhere}" does not stand on this disk.` },
    });
    expect(handle!.assistant.getPendingProposal()).toBeNull();

    // The removal takes what ThinnyTT installed, and the assistant is lent nothing more of ArtCraft.
    expect(await call(appRoute("photocraft", "install"), { method: "DELETE" })).toMatchObject({
      status: 200,
      body: { id: "photocraft", state: "missing", installed: false, helper: null, install: null },
    });
    expect(fake.removed).toEqual(["photocraft"]);
    expect(existsSync(dirname(helper))).toBe(false);
    expect(craftOffered()).toEqual([]);
  });

  test("opens the app itself when its bundle stands, and says so when it does not", async () => {
    const { home, host } = makeHome();
    tempParents.push(home);
    mkdirSync(join(home, "Applications", "PdfCraft.app", "Contents"), { recursive: true });
    writeFileSync(join(home, "Applications", "PdfCraft.app", "Contents", "Info.plist"), "<plist/>\n");
    // A folder named like a bundle, and nothing inside: not an app.
    mkdirSync(join(home, "Applications", "WordCraft.app"), { recursive: true });
    const bundle = join(home, "Applications", "PdfCraft.app");
    const opened: string[] = [];
    await start({ host, installer: fakeInstaller(home, markerOf("never-written")).installer, open: async (path) => void opened.push(path) });

    expect(await post(appRoute("pdfcraft", "open"))).toEqual({ status: 200, body: { opened: true, bundle } });
    expect(opened).toEqual([bundle]);
    expect(await post(appRoute("wordcraft", "open"))).toMatchObject({ status: 409, body: { code: "craft_no_bundle" } });
    expect(await post(appRoute("gridcraft", "open"))).toMatchObject({ status: 409, body: { code: "craft_no_bundle" } });
    expect((await call(appRoute("pdfcraft", "open"))).status).toBe(405);
    expect(opened).toEqual([bundle]);
  });

  test("says why when the app did not open", async () => {
    const { home, host } = makeHome();
    tempParents.push(home);
    mkdirSync(join(home, "Applications", "PdfCraft.app", "Contents"), { recursive: true });
    writeFileSync(join(home, "Applications", "PdfCraft.app", "Contents", "Info.plist"), "<plist/>\n");
    await start({
      host,
      installer: fakeInstaller(home, markerOf("never-written")).installer,
      open: async () => {
        throw new Error("open answered 1");
      },
    });

    expect(await post(appRoute("pdfcraft", "open"))).toEqual({
      status: 502,
      body: { error: "open answered 1", code: "craft_open_failed" },
    });
  });

  test("refuses an app the catalog does not know, and a method a route does not serve", async () => {
    const { home, host } = makeHome();
    tempParents.push(home);
    await start({ host, installer: fakeInstaller(home, markerOf("never-written")).installer, open: async () => undefined });

    for (const [action, method] of [
      ["install", "POST"],
      ["install", "DELETE"],
      ["verify", "POST"],
      ["open", "POST"],
    ] as const) {
      expect(await call(appRoute("photoshop", action), { method, ...(method === "POST" ? { body: "{}" } : {}) })).toEqual({
        status: 404,
        body: { error: '"photoshop" is not one of the Craft apps of ArtCraft.', code: "craft_not_found" },
      });
    }
    // Nothing else enters a path: no action the routes do not have.
    expect((await post(appRoute("photocraft", "uninstall"))).status).toBe(404);
    expect((await call(appRoute("photocraft", "verify"), { method: "DELETE" })).status).toBe(405);
    expect((await call(appRoute("photocraft", "install"))).status).toBe(405);
    expect(craftOffered()).toEqual([]);
  });
});
