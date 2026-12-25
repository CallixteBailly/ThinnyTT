import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleMcpMessage, type ComputerUseSocketCall } from "../src/computer-use-mcp";
import { runComputerUseIpcRequest, type ComputerUseExecutor } from "../src/computer-use-ipc";
import { isRemotePathAllowed } from "../src/remote-access";
import type { FetchImpl } from "../src/marketplace";
import { startQuietServer, type QuietServer } from "./support/quietServer";

let home: string;
let priorHome: string | undefined;
let fixture: QuietServer | undefined;
const blockedFetch: FetchImpl = async () => { throw new Error("Unexpected external request"); };

const service: ComputerUseExecutor = {
  async executeAction() { throw new Error("Unexpected Computer Use request"); },
  async executeBatch() { throw new Error("Unexpected Computer Use batch"); },
};

beforeEach(() => {
  priorHome = process.env.HOME;
  home = realpathSync(mkdtempSync(join(tmpdir(), "thinny-mcp-authoring-")));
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

async function start(fetchImpl = blockedFetch) {
  const skillBaseDir = join(home, "fixture-base");
  mkdirSync(skillBaseDir);
  return fixture = await startQuietServer({ skillBaseDir, fetchImpl });
}

function mcpSocket(server: QuietServer): ComputerUseSocketCall {
  return async (request) => ({
    id: 1,
    ...await runComputerUseIpcRequest(request, service, (name, args) => server.assistant.handleThinnyTool(name, args)),
  });
}

async function callTool(server: QuietServer, name: string, args: unknown) {
  const reply = await handleMcpMessage({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args },
  }, mcpSocket(server)) as { result: { isError: boolean; content: [{ text: string }] } };
  const { isError, content: [{ text }] } = reply.result;
  return { isError, data: isError ? text : JSON.parse(text) };
}

test("MCP advertises authoring tools with schemas and the IPC validates before dispatch", async () => {
  const names = ["thinny_save_skill", "thinny_save_subagent", "thinny_install_skill", "thinny_save_command"];
  const list = async (only: boolean) => {
    const reply = await handleMcpMessage(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      async () => { throw new Error("Listing must not reach the socket"); },
      only,
    ) as { result: { tools: { name: string; inputSchema: unknown }[] } };
    expect(reply.result.tools).toEqual(expect.arrayContaining(names.map((name) =>
      expect.objectContaining({ name, inputSchema: expect.objectContaining({ type: "object" }) }),
    )));
    return reply.result.tools.map((tool) => tool.name);
  };
  expect(await list(false)).toContain("computer_status");
  expect(await list(true)).not.toContain("computer_status");
  const tool = { name: "thinny_save_skill", args: { name: "example" } };
  const exec = async (name: string, args: Record<string, unknown>) => ({ ok: true, result: { name, args } });
  expect(await runComputerUseIpcRequest({ thinnyTool: tool }, service, exec)).toEqual({ ok: true, result: tool });
  expect(await runComputerUseIpcRequest({ thinnyTool: tool }, service)).toMatchObject({ ok: false });
  expect(await runComputerUseIpcRequest({ thinnyTool: { name: 7 } }, service, exec)).toMatchObject({ ok: false });
});

test("MCP saves skills, subagents, and commands in ThinnyTT; command names cannot be overwritten", async () => {
  const server = await start();
  const saved = await callTool(server, "thinny_save_skill", { name: "review", description: "Checks changes\nagainst expectations", body: "Read the patch." });
  const path = join(home, ".thinnytt", "skills", "review", "SKILL.md");
  expect(saved).toEqual({ isError: false, data: { name: "review", path, replaced: false } });
  expect(readFileSync(path, "utf8")).toContain('description: "Checks changes against expectations"');
  expect(readFileSync(path, "utf8").trimEnd()).toEndWith("<!-- written by ThinnyTT into the source user -->");
  expect(server.orchestrator.skillBase.find("review")?.source).toBe("user");
  expect(await callTool(server, "thinny_save_subagent", { name: "Review agent", description: "Review changes", skills: ["review"] }))
    .toMatchObject({ isError: false, data: { slug: "review-agent", source: "by hand" } });
  expect(await (await server.call("GET", "/api/subagents")).json())
    .toMatchObject({ subagents: [{ slug: "review-agent" }] });
  expect(await callTool(server, "thinny_save_command", { name: "review-patch", template: "Review {args}" }))
    .toMatchObject({ isError: false, data: { name: "review-patch", createdFrom: "agent" } });
  expect(await callTool(server, "thinny_save_command", { name: "review-patch", template: "Overwrite" }))
    .toMatchObject({ isError: true });
  expect(await callTool(server, "thinny_save_subagent", { name: "Unsupported skill", skills: ["missing"] }))
    .toMatchObject({ isError: true, data: "Unknown skill: missing" });
  expect(await callTool(server, "thinny_arbitrary", {})).toMatchObject({ isError: true, data: expect.stringContaining("Known:") });
  server.db.addRule({ text: "Never run create_command.", category: "approval" });
  expect(await callTool(server, "thinny_save_command", { name: "blocked-command", template: "Review {args}" }))
    .toMatchObject({ isError: true, data: expect.stringContaining("Blocked by owner rule") });
  expect(server.db.automations.commands().map((command) => command.name)).toEqual(["review-patch"]);
  expect(existsSync(join(home, ".claude"))).toBe(false);
  expect(existsSync(join(home, ".zcode"))).toBe(false);
});

test("assistant saves can replace authored skills, refuse unsafe paths, and promote learned skills by route", async () => {
  const server = await start();
  const output = join(home, ".thinnytt", "skills", "review", "SKILL.md");
  for (const name of ["", "../outside", "a/b", "z".repeat(90)]) {
    expect((await server.assistant.executeTool("save_skill", { name, body: "Fixture" })).ok).toBe(false);
  }
  expect(existsSync(join(home, ".thinnytt", "skills"))).toBe(false);
  expect((await server.assistant.executeTool("save_skill", { name: "review", body: "First instructions." })).ok).toBe(true);
  expect(await server.assistant.executeTool("save_skill", { name: "review", body: "Second instructions." }))
    .toMatchObject({ ok: true, result: { replaced: true }, action: { summary: expect.stringContaining("replaced") } });
  expect(readFileSync(output, "utf8")).toContain("Second instructions.");

  const outside = join(home, "fixture-outside.md");
  writeFileSync(outside, "Protected fixture");
  rmSync(output);
  symlinkSync(outside, output);
  expect((await server.assistant.executeTool("save_skill", { name: "review", body: "Third instructions." })).ok).toBe(false);
  expect(readFileSync(outside, "utf8")).toBe("Protected fixture");

  const learned = server.db.upsertLearnedSkill({ name: "Audit notes", description: "Audit a fixture", body: "Read the note." })!;
  const route = `/api/assistant/skills/${learned.id}/promote`;
  expect(isRemotePathAllowed("POST", route)).toBe(false);
  expect(isRemotePathAllowed("PUT", "/api/sessions/fixture/goal")).toBe(true);
  expect(await (await server.call("POST", route)).json())
    .toMatchObject({ skill: { id: learned.id, version: learned.version }, installed: { name: "audit-notes" } });
  expect(readFileSync(join(home, ".thinnytt", "skills", "audit-notes", "SKILL.md"), "utf8"))
    .toContain('<!-- promoted from the learned skill "Audit notes" -->');
  expect(server.db.getLearnedSkill(learned.id)).toEqual(learned);
  expect((await server.call("POST", "/api/assistant/skills/missing/promote")).status).toBe(404);

  const other = server.db.upsertLearnedSkill({ name: "Refine draft", description: "", body: "Refine the draft." })!;
  expect(await server.assistant.executeTool("promote_learned_skill", { name: other.name.toUpperCase() }))
    .toMatchObject({ ok: true, result: { skill: { id: other.id }, saved: { name: "refine-draft" } } });
});

test("MCP installation waits for approval and uses the inspected fixture", async () => {
  const commit = "a".repeat(40);
  const filename = "skills/pinned/SKILL.md";
  const fakeFetch: FetchImpl = async (request) => {
    const url = new URL(request);
    if (url.hostname === "api.github.com") {
      if (url.pathname.includes("/commits/")) return Response.json({ sha: commit });
      if (url.pathname.includes("/git/trees/")) return Response.json({ tree: [{ path: filename, size: 60, type: "blob", mode: "100644" }] });
      return Response.json({ default_branch: "main" });
    }
    if (url.hostname === "raw.githubusercontent.com" && url.pathname.endsWith(`/${commit}/${filename}`)) {
      return new Response("---\nname: pinned\ndescription: Inspect fixture\n---\n\nRead the fixture.");
    }
    throw new Error("Unexpected fixture URL");
  };
  const server = await start(fakeFetch);
  const reply = await callTool(server, "thinny_install_skill", { kind: "skill", source: "sample/skills", name: "pinned" });
  const id = reply.data.id;
  expect(typeof id).toBe("string");
  expect(reply).toMatchObject({ isError: false, data: { waiting: true } });
  expect(server.assistant.getPendingProposal()?.id).toBe(id);
  expect(server.db.marketplace.listInstalledExtensions()).toEqual([]);
  expect(existsSync(join(home, ".thinnytt", "skills", "pinned"))).toBe(false);
  expect((await server.call("POST", `/api/assistant/proposal/${id}`, { accepted: true })).status).toBe(200);
  expect(server.db.marketplace.listInstalledExtensions()).toMatchObject([{ name: "pinned", commit, targets: [] }]);
  expect(readFileSync(join(home, ".thinnytt", "skills", "pinned", "SKILL.md"), "utf8")).toContain("Read the fixture.");
  expect(await callTool(server, "thinny_save_skill", { name: "pinned", body: "Protected installation." }))
    .toMatchObject({ isError: true });
  const installed = server.db.marketplace.listInstalledExtensions()[0]!;
  expect((await server.call("DELETE", `/api/marketplace/installed/${installed.id}`)).status).toBe(200);
  expect(server.orchestrator.skillBase.find("pinned")).toBeNull();
  expect(await callTool(server, "thinny_save_skill", { name: "pinned", body: "A new local skill." }))
    .toMatchObject({ isError: false });
  expect(server.orchestrator.skillBase.find("pinned")?.source).toBe("user");
});

test("assistant goal authoring validates its target and seeks consent before proposing a verifier", async () => {
  const server = await start();
  const project = server.project("GoalFixture").record;
  const { session } = await server.orchestrator.createSession({ projectId: project.id, agentType: "claude" });
  expect((await server.assistant.executeTool("set_goal", { sessionId: "missing", objective: "Check" })).ok).toBe(false);
  const args = { sessionId: session.id, objective: "Check fixture", verifyCommand: "bun test", maxRounds: 1, maxCostUsd: 2, maxMinutes: 30 };
  expect(await server.assistant.executeTool("set_goal", args)).toMatchObject({ ok: true, result: { waiting: true } });
  expect(server.db.getSessionGoal(session.id)).toBeNull();
  const proposal = server.assistant.getPendingProposal()!;
  expect((await server.call("POST", `/api/assistant/proposal/${proposal.id}`, { accepted: false })).status).toBe(200);
  expect(server.db.getSessionGoal(session.id)).toBeNull();
  expect(await server.assistant.executeTool("set_goal", { ...args, verifyCommand: undefined }))
    .toMatchObject({ ok: true, result: { objective: "Check fixture", maxRounds: 1, maxCostUsd: 2, maxMinutes: 30 } });
});
