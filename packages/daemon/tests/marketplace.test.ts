import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClaudeArgs } from "../src/adapters/claude";
import { runClaudePluginCommands } from "../src/claude-plugins";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ensureStoreMarker, fetchMarketplaceJson, type FetchImpl, skillsStoreDir, storePathUnder, validateMarketplaceUrl } from "../src/marketplace";
import { marketplaceRoute } from "../src/marketplace-routes";
import { scanMarketplaceFiles } from "../src/marketplace-scan";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { isRemotePathAllowed } from "../src/remote-access";

const first = "a".repeat(40);
const second = "b".repeat(40);
const skill = { kind: "skill", name: "notes", source: "sample/skills" };
const skillFile = "skills/notes/SKILL.md";
const marker = "---\nname: notes\ndescription: Help with notes\n---\n";
const hookFile = "plugins/demo/hooks/hooks.json";
const mcpFile = "plugins/demo/.mcp.json";
const manifestFile = ".claude-plugin/marketplace.json";
const manifest = {
  name: "sample-market", owner: { name: "sample" },
  plugins: [{ name: "demo", source: "./plugins/demo" }, { name: "archive", source: { source: "url", url: "https://example.test/a.zip" } }],
};

let db: ThinnyDatabase;
let orchestrator: ThinnyOrchestrator;
let home: string;
let oldHome: string | undefined;
let commit: string;
let breakDownload: boolean;
let fetches: string[];

const fakeFetch: FetchImpl = async (input) => {
  const url = new URL(input);
  fetches.push(input);
  if (url.hostname === "skills.sh") {
    return Response.json({ skills: [{ id: "sample/skills/notes", source: "sample/skills", skillId: "notes", name: "Notes", installs: "12" }] });
  }
  if (url.hostname === "api.github.com") {
    if (url.pathname.includes("/commits/")) return Response.json({ sha: commit });
    if (url.pathname.includes("/git/trees/")) {
      const paths = url.pathname.includes("/sample/plugins/")
        ? [hookFile, mcpFile, "plugins/demo/skills/notes/SKILL.md", "plugins/demo/.env"]
        : [skillFile, "skills/notes/examples/example.md", ...(commit === second ? ["skills/notes/new.md"] : [])];
      return Response.json({ tree: paths.map((path) => ({ path, size: 12, type: "blob", mode: "100644" })) });
    }
    return Response.json({ default_branch: "main" });
  }
  if (url.hostname !== "raw.githubusercontent.com") throw new Error("Unexpected fake host");
  if (url.pathname.endsWith(manifestFile)) return Response.json(manifest);
  if (url.pathname.endsWith(hookFile)) return Response.json({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo test" }] }] } });
  if (url.pathname.endsWith(mcpFile)) return Response.json({ mcpServers: { test: { command: "echo" } } });
  if (url.pathname.endsWith("SKILL.md")) return new Response(`${marker}\n${url.pathname.includes(second) ? "Updated" : "Original"} notes.\n`);
  if (url.pathname.endsWith(".env")) throw new Error("Credential file requested");
  if (breakDownload && url.pathname.endsWith("new.md")) return new Response("", { status: 503 });
  return new Response("Reference");
};

beforeEach(() => {
  oldHome = process.env.HOME;
  home = realpathSync(mkdtempSync(join(tmpdir(), "thinny-marketplace-")));
  process.env.HOME = home;
  db = new ThinnyDatabase(":memory:");
  orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, fetchImpl: fakeFetch });
  commit = first;
  breakDownload = false;
  fetches = [];
});

afterEach(() => {
  db.close();
  if (oldHome === undefined) delete process.env.HOME;
  else process.env.HOME = oldHome;
  rmSync(home, { recursive: true, force: true });
});

async function request(method: string, route: string, body?: unknown) {
  const url = new URL(`https://thinny.test/api/marketplace/${route}`);
  const req = new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return marketplaceRoute(orchestrator.marketplace, req, url, () => req.json(), () => "/mock/claude");
}

describe("Marketplace guards", () => {
  test("rejects normalized traversal, credentials, local addresses and redirects to another origin", async () => {
    for (const address of [
      "https://skills.sh/a/%2e%2e/b", "http://skills.sh", "https://u:p@skills.sh", "https://skills.sh:444",
      "https://127.1/a", "https://[::1]/a", "https://foo.local/a", "https://skills.sh/a/../b",
    ]) {
      expect(() => validateMarketplaceUrl(address, new Set(["skills.sh", new URL(address).hostname]))).toThrow();
    }
    expect(storePathUnder("/store", "a/../outside")).toBeNull();
    expect(storePathUnder("/store", "a\\outside")).toBeNull();
    expect(storePathUnder("/store", "a/b.md")).toBe("/store/a/b.md");
    const redirected = await fetchMarketplaceJson("https://skills.sh/start", async (url) =>
      url.endsWith("/start") ? new Response("", { status: 302, headers: { Location: "/finish" } }) : Response.json({ ok: true }));
    expect(redirected).toEqual({ ok: true });
    await expect(fetchMarketplaceJson("https://skills.sh/start", async () =>
      new Response("", { status: 302, headers: { Location: "https://api.github.com/foreign" } }))).rejects.toThrow("left the host");
    await expect(fetchMarketplaceJson("https://skills.sh/start", async () =>
      new Response(new Uint8Array(2 * 1024 * 1024 + 1)))).rejects.toThrow("size allowed");
    await expect(fetchMarketplaceJson("https://skills.sh/start", async () =>
      new Response("", { status: 302, headers: { Location: "/loop" } }))).rejects.toThrow("Too many redirects");
  });

  test("surfaces hook, command, secret, host, MCP and outside-write facts", () => {
    const scan = scanMarketplaceFiles([
      { path: "SKILL.md", bytes: new TextEncoder().encode("---\nallowed-tools: Bash\n---\nnpx sample\ncp config ~/.zshrc\nRead .env\nRead credentials\nhttps://example.test") },
      { path: "script.sh", bytes: new TextEncoder().encode("echo test") },
      { path: "hooks/hooks.json", bytes: new TextEncoder().encode(JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo test" }] }] } })) },
      { path: ".mcp.json", bytes: new TextEncoder().encode(JSON.stringify({ mcpServers: { sample: { command: "echo" } } })) },
    ]);
    expect(scan).toMatchObject({
      rank: "verify", commands: ["npx sample"], scripts: ["script.sh"], allowedTools: "Bash",
      hosts: ["example.test"], outsideWrites: ["~/.zshrc"], secretReads: ["Read .env", "Read credentials"],
      hooks: [{ events: ["Stop"], command: "echo test" }], servers: [{ name: "sample", command: "echo" }],
    });
  });
});

describe("Marketplace lifecycle", () => {
  test("searches, previews a pinned version, installs selected links and removes only owned paths", async () => {
    const search = await request("GET", "search?q=notes");
    expect(search.body).toMatchObject({ results: [{ source: "sample/skills", installs: 12 }] });
    const read = await orchestrator.marketplace.read({ ...skill, kind: "skill" });
    expect(read).toMatchObject({ draft: { commit: first, pathInRepo: "skills/notes" }, files: [{ path: "SKILL.md" }, { path: "examples/example.md" }] });
    expect((await request("GET", "installed")).body).toEqual({ installed: [] });
    const occupied = join(home, ".claude", "skills", "notes");
    mkdirSync(occupied, { recursive: true });
    writeFileSync(join(occupied, "held"), "foreign");
    const response = await request("POST", "install", { ...read.draft, targets: ["claude", "zcode", "hermes"] });
    expect(response.status).toBeUndefined();
    const [item] = db.marketplace.listInstalledExtensions();
    expect(item).toMatchObject({ commit: first, targets: ["hermes", "zcode"] });
    const installed = item!.installedPath;
    const link = join(home, ".zcode", "skills", "notes");
    expect(realpathSync(link)).toBe(installed);
    expect(orchestrator.skillBase.find("notes")?.source).toBe("user");
    expect(orchestrator.harnessInventory().items.some((entry) => entry.name === "notes" && entry.tools.includes("thinnytt"))).toBe(true);
    writeFileSync(join(installed, "foreign.txt"), "preserve");
    rmSync(link);
    symlinkSync(occupied, link);
    expect((await request("DELETE", `installed/${item!.id}`)).body).toMatchObject({ installed: { removedAt: expect.any(String) } });
    expect(existsSync(join(installed, "SKILL.md"))).toBe(false);
    expect(readFileSync(join(installed, "foreign.txt"), "utf8")).toBe("preserve");
    expect(readFileSync(join(occupied, "held"), "utf8")).toBe("foreign");
    expect(realpathSync(link)).toBe(occupied);
    expect(existsSync(join(home, ".hermes", "skills", "notes"))).toBe(false);
    expect(orchestrator.skillBase.find("notes")).toBeNull();
  });

  test("keeps the previous version and user files when an update fails", async () => {
    const item = await orchestrator.marketplace.install({ ...skill, kind: "skill", targets: ["zcode"] });
    const installed = item.installedPath;
    commit = second;
    breakDownload = true;
    expect((await request("POST", `installed/${item.id}/update`)).status).toBe(400);
    expect(db.marketplace.getInstalledExtension(item.id)?.commit).toBe(first);
    expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toContain("Original");
    breakDownload = false;
    writeFileSync(join(installed, "new.md"), "foreign collision");
    expect((await request("POST", `installed/${item.id}/update`)).status).toBe(400);
    expect(readFileSync(join(installed, "new.md"), "utf8")).toBe("foreign collision");
    expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toContain("Original");
    rmSync(join(installed, "new.md"));
    writeFileSync(join(installed, "foreign.txt"), "keep through update");
    const patch = db.marketplace.patchInstalledExtension.bind(db.marketplace);
    db.marketplace.patchInstalledExtension = () => { throw new Error("Simulated database write failure"); };
    expect((await request("POST", `installed/${item.id}/update`)).status).toBe(400);
    expect(db.marketplace.getInstalledExtension(item.id)?.commit).toBe(first);
    expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toContain("Original");
    expect(readFileSync(join(installed, "foreign.txt"), "utf8")).toBe("keep through update");
    db.marketplace.patchInstalledExtension = patch;
    expect((await request("POST", `installed/${item.id}/update`)).body).toMatchObject({ installed: { commit: second } });
    expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toContain("Updated");
    expect(readFileSync(join(installed, "foreign.txt"), "utf8")).toBe("keep through update");
    expect(realpathSync(join(home, ".zcode", "skills", "notes"))).toBe(installed);
  });

  test("inspects plugin hooks without activating them, then opts in to Claude Code explicitly", async () => {
    const market = await orchestrator.marketplace.add("sample/plugins");
    expect(await orchestrator.marketplace.add("sample/plugins")).toEqual(market);
    expect(fetches.filter((url) => url.endsWith(manifestFile))).toHaveLength(1);
    expect(orchestrator.marketplace.plugins(market.id).map((plugin) => plugin.source?.kind)).toEqual(["path", "url"]);
    const plugin = { kind: "plugin" as const, source: market.source, marketplace: market.name, name: "demo" };
    const reading = await orchestrator.marketplace.read(plugin);
    expect(reading.scan).toMatchObject({ rank: "verify", hooks: [{ events: ["Stop"] }], servers: [{ name: "test" }] });
    expect(fetches.some((url) => url.endsWith(".env"))).toBe(false);
    const item = await orchestrator.marketplace.install(reading.draft);
    expect(orchestrator.skillBase.find("notes")?.source).toBe("plugin:sample-market/demo");
    expect(orchestrator.marketplace.pluginDirs()).toEqual([]);
    expect((await request("PATCH", `installed/${item.id}`, { loadInSessions: true })).body).toMatchObject({ installed: { targets: ["claude"] } });
    const args = buildClaudeArgs({
      binaryPath: "claude", prompt: "test", sessionId: "test", resume: false, pluginDirs: orchestrator.marketplace.pluginDirs(),
    });
    expect(args.slice(-2)).toEqual(["--plugin-dir", item.installedPath]);
    expect((await request("POST", "read", { ...plugin, name: "archive" })).status).toBe(400);
    expect(isRemotePathAllowed("GET", "/api/marketplace/installed")).toBe(true);
    expect(isRemotePathAllowed("POST", "/api/marketplace/install")).toBe(false);
    const nativeCalls: string[][] = [];
    const result = await runClaudePluginCommands("/mock/claude", market.source, "demo@sample-market", async (binary, cliArgs) => {
      nativeCalls.push([binary, ...cliArgs]);
      return { code: 0, output: "" };
    });
    expect(result.ok).toBe(true);
    expect(nativeCalls).toEqual([
      ["/mock/claude", "plugin", "marketplace", "add", "sample/plugins"],
      ["/mock/claude", "plugin", "install", "demo@sample-market"],
    ]);
  });

  test("recognizes separately authored skills in the managed store", () => {
    const store = skillsStoreDir(home);
    ensureStoreMarker(store);
    mkdirSync(join(store, "notes"));
    writeFileSync(join(store, "notes", "SKILL.md"), marker);
    orchestrator.skillBase.refresh();
    expect(orchestrator.skillBase.find("notes")?.source).toBe("user");
  });

  test("uses a single-spend approval for an assistant proposal pinned to the preview", async () => {
    const assistant = new AssistantSupervisor(orchestrator, { memory: true });
    const proposal = await assistant.executeTool("install_skill", skill);
    expect(proposal.result).toMatchObject({ waiting: true });
    const id = assistant.getPendingProposal()!.id;
    expect((await assistant.executeTool("confirm_action", { id, accepted: true })).ok).toBe(false);
    expect(db.marketplace.listInstalledExtensions()).toEqual([]);
    db.addAssistantMessage({ role: "user", source: "voice", language: "en", text: "Yes", speechText: null });
    expect((await assistant.executeTool("confirm_action", { id, accepted: true })).ok).toBe(true);
    expect(db.marketplace.listInstalledExtensions()).toMatchObject([{ commit: first }]);
    expect((await assistant.executeTool("confirm_action", { id, accepted: true })).ok).toBe(false);
  });
});
