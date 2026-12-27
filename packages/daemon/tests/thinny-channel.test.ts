import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleMcpMessage, type ComputerUseSocketCall } from "../src/computer-use-mcp";
import { runComputerUseIpcRequest, type ComputerUseExecutor } from "../src/computer-use-ipc";
import { startQuietServer, type QuietServer } from "./support/quietServer";

let home: string;
let priorHome: string | undefined;
let fixture: QuietServer | undefined;

const service: ComputerUseExecutor = {
  async executeAction() {
    throw new Error("Unexpected Computer Use request");
  },
  async executeBatch() {
    throw new Error("Unexpected Computer Use batch");
  },
};

beforeEach(() => {
  priorHome = process.env.HOME;
  home = realpathSync(mkdtempSync(join(tmpdir(), "thinny-channel-")));
  process.env.HOME = home;
});

afterEach(async () => {
  try {
    await fixture?.stop();
  } finally {
    fixture = undefined;
    if (priorHome === undefined) delete process.env.HOME;
    else process.env.HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
  }
});

async function start(): Promise<QuietServer> {
  return fixture = await startQuietServer({});
}

function mcpSocket(server: QuietServer): ComputerUseSocketCall {
  return async (request) => ({
    id: 1,
    ...await runComputerUseIpcRequest(request, service, (name, args) => server.assistant.handleThinnyTool(name, args)),
  });
}

async function toolNames(server: QuietServer, mode: "admin" | "admin-cu" | boolean): Promise<string[]> {
  const reply = await handleMcpMessage(
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
    async () => {
      throw new Error("Listing must not reach the socket");
    },
    mode,
  ) as { result: { tools: { name: string }[] } };
  return reply.result.tools.map((tool) => tool.name);
}

async function call(server: QuietServer, name: string, args: unknown) {
  const reply = await handleMcpMessage(
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } },
    mcpSocket(server),
    "admin",
  ) as { result: { isError: boolean; content: [{ text: string }] } };
  const { isError, content: [{ text }] } = reply.result;
  return { isError, data: isError ? text : JSON.parse(text) };
}

test("the admin channel carries authoring and administration, and no screen tool", async () => {
  await start();
  const names = await toolNames(fixture!, "admin");
  expect(names).toContain("thinny_save_skill");
  expect(names).toContain("thinny_save_command");
  expect(names).toContain("thinny_list_projects");
  expect(names).toContain("thinny_save_memory");
  expect(names).toContain("thinny_list_schedules");
  expect(names).not.toContain("computer_status");
  expect(names).not.toContain("computer_screenshot");
});

test("the admin-cu channel adds the screen tools to the administration", async () => {
  await start();
  const names = await toolNames(fixture!, "admin-cu");
  expect(names).toContain("thinny_list_projects");
  expect(names).toContain("computer_status");
});

test("the authoring channel of Claude Code keeps exactly its four tools", async () => {
  await start();
  const names = await toolNames(fixture!, true);
  expect(names).toContain("thinny_save_skill");
  expect(names).not.toContain("thinny_list_projects");
  expect(names).not.toContain("computer_status");
});

test("a call of a screen tool on the admin channel is refused before the socket", async () => {
  await start();
  const reply = await handleMcpMessage(
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "computer_status", arguments: {} } },
    async () => {
      throw new Error("The screen must not be reached on the admin channel");
    },
    "admin",
  ) as { result: { isError: boolean; content: [{ text: string }] } };
  expect(reply.result.isError).toBe(true);
});

test("the channel keeps a fact of memory and finds it again", async () => {
  const server = await start();
  const saved = await call(server, "thinny_save_memory", { text: "  Le client veut des livraisons le vendredi.  " });
  expect(saved.isError).toBe(false);
  const fact = saved.data as { id: string; text: string };
  expect(fact.text).toBe("Le client veut des livraisons le vendredi.");

  const found = await call(server, "thinny_recall_memory", { query: "livraisons vendredi" });
  expect(found.isError).toBe(false);
  const facts = (found.data as { facts: { id: string; text: string }[] }).facts;
  expect(facts.some((row) => row.id === fact.id)).toBe(true);

  const forgotten = await call(server, "thinny_forget_memory", { id: fact.id });
  expect(forgotten.isError).toBe(false);
  const again = await call(server, "thinny_recall_memory", { query: "livraisons vendredi" });
  const left = (again.data as { facts: { id: string }[] }).facts;
  expect(left.some((row) => row.id === fact.id)).toBe(false);
});

test("the channel reads the settings, saves a server of MCP and refuses a bad one", async () => {
  const server = await start();
  const listed = await call(server, "thinny_list_mcp_servers", {});
  expect((listed.data as { servers: unknown[] }).servers).toEqual([]);

  const saved = await call(server, "thinny_save_mcp_server", {
    name: "cloudflare-docs",
    command: "npx",
    args: ["-y", "mcp-remote", "https://docs.mcp.cloudflare.com/sse"],
  });
  expect(saved.isError).toBe(false);
  const servers = (saved.data as { servers: { name: string; command: string }[] }).servers;
  expect(servers.map((row) => row.name)).toEqual(["cloudflare-docs"]);
  expect(server.db.getSettings().thinnyMcpServers.length).toBe(1);

  const bad = await call(server, "thinny_save_mcp_server", { name: "computer-use", command: "npx" });
  expect(bad.isError).toBe(true);
  const shell = await call(server, "thinny_save_mcp_server", { name: "evil", command: "sh -c x" });
  expect(shell.isError).toBe(true);

  const gone = await call(server, "thinny_delete_mcp_server", { name: "cloudflare-docs" });
  expect(gone.isError).toBe(false);
  expect((gone.data as { servers: unknown[] }).servers).toEqual([]);
});

test("the settings of the channel apply at once, in the whitelist only", async () => {
  const server = await start();
  const read = await call(server, "thinny_get_settings", {});
  expect((read.data as { defaultAgent: string }).defaultAgent).toBe("thinny");

  const changed = await call(server, "thinny_set_settings", { patch: { agentApprovals: "ask" } });
  expect(changed.isError).toBe(false);
  expect(server.db.getSettings().agentApprovals).toBe("ask");

  const refused = await call(server, "thinny_set_settings", { patch: { assistantApiKey: "nope" } });
  expect(refused.isError).toBe(true);
  expect(server.db.getSettings().agentApprovals).toBe("ask");

  // The mode keeps its two words: the name it wore before every agent shared it is refused.
  const oldWord = await call(server, "thinny_set_settings", { patch: { agentApprovals: "never" } });
  expect(oldWord.isError).toBe(true);
  expect(server.db.getSettings().agentApprovals).toBe("ask");
  const full = await call(server, "thinny_set_settings", { patch: { agentApprovals: "full" } });
  expect(full.isError).toBe(false);
  expect(server.db.getSettings().agentApprovals).toBe("full");
});

test("the channel saves knowledge on a project and reads it back", async () => {
  const server = await start();
  const project = server.db.listProjects()[0] ?? server.db.upsertProject({
    name: "kanban-test",
    path: join(home, "kanban-test"),
    defaultAgent: "thinny",
    gitBranch: null,
  });
  expect(project).not.toBeNull();

  const saved = await call(server, "thinny_save_knowledge", {
    projectId: project!.id,
    kind: "businessLogic",
    text: "Le tableau porte des sessions par état.",
  });
  expect(saved.isError).toBe(false);

  const read = await call(server, "thinny_read_knowledge", { projectId: project!.id });
  expect(read.isError).toBe(false);
  expect((read.data as { businessLogic: string }).businessLogic).toBe("Le tableau porte des sessions par état.");

  const projects = await call(server, "thinny_list_projects", {});
  const listed = (projects.data as { projects: { id: string }[] }).projects;
  expect(listed.some((row) => row.id === project!.id)).toBe(true);
});

test("the health of the daemon reads itself without a model", async () => {
  const server = await start();
  const health = await call(server, "thinny_daemon_health", {});
  expect(health.isError).toBe(false);
  const data = health.data as { defaultAgent: string; sessions: { total: number }; agents: unknown };
  expect(data.defaultAgent).toBe("thinny");
  expect(typeof data.sessions.total).toBe("number");
  expect(Array.isArray(data.agents)).toBe(true);
});
