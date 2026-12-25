import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionRecord, SubagentDefinition } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";
import { buildClaudeArgs } from "../src/adapters/claude";
import { isRemotePathAllowed } from "../src/remote-access";
import { definitionFromFile, SUBAGENT_EXPORT_MARK } from "../src/subagents";
import { startQuietServer, type QuietServer } from "./support/quietServer";

let home: string;
let priorHome: string | undefined;
let server: QuietServer | undefined;

beforeEach(() => {
  priorHome = process.env.HOME;
  home = mkdtempSync(join(tmpdir(), "thinny-subagents-"));
  process.env.HOME = home;
});

afterEach(async () => {
  try {
    await server?.stop();
  } finally {
    server = undefined;
    if (priorHome === undefined) delete process.env.HOME;
    else process.env.HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
  }
});

async function start() {
  const skillBaseDir = join(home, "skills");
  mkdirSync(skillBaseDir);
  return server = await startQuietServer({
    skillBaseDir,
    fetchImpl: async () => { throw new Error("Unexpected external request"); },
  });
}

test("subagent routes validate, copy, update, and retain retired definitions", async () => {
  const fixture = await start();
  expect(await (await fixture.call("GET", "/api/subagents")).json()).toEqual({ subagents: [] });
  expect((await fixture.call("POST", "/api/subagents", { name: " " })).status).toBe(400);
  expect((await fixture.call("POST", "/api/subagents", { name: "Reviewer", skills: ["absent"] })).status).toBe(400);
  const specialist = fixture.orchestrator.createSpecialistByHand({
    name: "Review Team", domain: "Review changes", mission: "Inspect each change", triggers: ["inspect"],
  });
  if (!specialist.ok) throw new Error(specialist.error);
  const create = () => fixture.call("POST", "/api/subagents", { specialistId: specialist.specialist.id });
  const first = await create();
  expect(first.status).toBe(200);
  const { subagent } = await first.json() as { subagent: SubagentDefinition };
  expect(subagent).toMatchObject({
    slug: "review-team",
    description: "Review changes",
    instructions: "Inspect each change",
    source: `specialist:${specialist.specialist.id}`,
  });
  expect(await (await create()).json()).toMatchObject({ subagent: { slug: "review-team-2" } });
  const route = `/api/subagents/${subagent.id}`;
  expect((await fixture.call("PATCH", route, { name: "   " })).status).toBe(400);
  expect(await (await fixture.call("PATCH", route, { tools: [" Read ", "Read", ""] })).json())
    .toMatchObject({ subagent: { tools: ["Read"] } });
  expect(await (await fixture.call("DELETE", route)).json())
    .toMatchObject({ subagent: { id: subagent.id, available: false, retiredAt: expect.any(String) } });
  expect(fixture.db.getSubagent(subagent.id)?.available).toBe(false);
  expect(fixture.orchestrator.harnessInventory().items).toContainEqual(
    expect.objectContaining({ name: "Review Team", enabled: false }),
  );
  expect((await fixture.call("PATCH", "/api/subagents/missing", {})).status).toBe(404);
  expect(await (await fixture.call("PATCH", route, { available: true })).json())
    .toMatchObject({ subagent: { available: true, retiredAt: null } });
  expect(isRemotePathAllowed("GET", "/api/subagents")).toBe(true);
  for (const method of ["POST", "PATCH", "DELETE"]) expect(isRemotePathAllowed(method, route)).toBe(false);
});

test("import only copies listed definitions, while export and removal preserve foreign files", async () => {
  const fixture = await start();
  const folder = join(home, ".claude", "agents");
  mkdirSync(folder, { recursive: true });
  const foreign = "---\nname: Fixture Reviewer\ndescription: Check changes\ntools: Read, Bash\n---\n\nReview the patch.\n";
  const file = join(folder, "fixture-reviewer.md");
  writeFileSync(file, foreign);
  const outside = join(home, "outside.md");
  writeFileSync(outside, foreign);
  expect((await fixture.call("POST", "/api/subagents/import", { path: outside })).status).toBe(404);
  const imported = await fixture.call("POST", "/api/subagents/import", { path: file });
  expect(imported.status).toBe(200);
  const { subagent } = await imported.json() as { subagent: SubagentDefinition };
  expect(subagent).toMatchObject({ instructions: "Review the patch.", tools: ["Read", "Bash"], source: `claude: ${file}` });
  expect(await (await fixture.call("POST", "/api/subagents/import", { path: file })).json())
    .toMatchObject({ subagent: { slug: "fixture-reviewer-2" } });
  const route = `/api/subagents/${subagent.id}/export`;
  expect(await (await fixture.call("POST", route, { tool: "claude" })).json()).toMatchObject({ conflict: "claude" });
  expect(await (await fixture.call("DELETE", `${route}/claude`)).json()).toMatchObject({ kept: true });
  expect(readFileSync(file, "utf8")).toBe(foreign);
  expect((await fixture.call("POST", route, { tool: "hermes" })).status).toBe(400);
  expect(await (await fixture.call("POST", route, { tool: "zcode" })).json()).toMatchObject({ exported: ["zcode"], conflict: null });
  const exportedFile = join(home, ".zcode", "agents", "fixture-reviewer.md");
  const content = readFileSync(exportedFile, "utf8");
  expect(content.trimEnd().endsWith(SUBAGENT_EXPORT_MARK)).toBe(true);
  expect(definitionFromFile("fixture-reviewer.md", content)).toMatchObject({ name: "Fixture Reviewer", instructions: "Review the patch." });
  expect(await (await fixture.call("DELETE", `${route}/zcode`)).json()).toMatchObject({ exported: [], kept: false });
  expect(() => readFileSync(exportedFile)).toThrow();
  symlinkSync(outside, exportedFile);
  expect(await (await fixture.call("POST", route, { tool: "zcode" })).json()).toMatchObject({ conflict: "zcode" });
  expect(readFileSync(outside, "utf8")).toBe(foreign);
  rmSync(join(home, ".zcode"), { recursive: true });
  symlinkSync(join(home, ".claude"), join(home, ".zcode"));
  expect(await (await fixture.call("POST", route, { tool: "zcode" })).json()).toMatchObject({ conflict: "zcode" });
  expect(readFileSync(file, "utf8")).toBe(foreign);
});

test("delegation briefs a main session, reapplies its definition on follow-up, and stops on retirement", async () => {
  const fixture = await start();
  const project = fixture.project("DelegationFixture").record;
  const definition = fixture.db.createSubagent({
    slug: "reviewer", name: "Reviewer", description: "Review fixture changes", instructions: "Check each changed line.", model: "sonnet",
  });
  const unknown = await fixture.assistant.executeTool("delegate", { name: "unknown", task: "Inspect" });
  expect(unknown.ok).toBe(false);
  expect(unknown.result).toMatchObject({ error: expect.stringContaining("Reviewer") });
  expect((await fixture.assistant.executeTool("delegate", { name: "Reviewer" })).ok).toBe(false);
  const args = { name: "Reviewer", task: "Review the fixture", project: project.name, agentType: "claude" };
  const exec = await fixture.assistant.executeTool("delegate", args);
  expect(exec.ok).toBe(true);
  const session = exec.result as SessionRecord;
  expect(session).toMatchObject({ subagentType: "reviewer", title: expect.stringContaining("Reviewer : Review the fixture") });
  expect(session.parentNativeId ?? null).toBeNull();
  const adapter = fixture.adapters.claude!;
  expect(adapter.turns[0]?.model).toBe("sonnet");
  expect(adapter.turns[0]?.prompt).toContain("Check each changed line.");
  expect(adapter.turns[0]?.subagents).toMatchObject([{ slug: "reviewer", prompt: "Check each changed line." }]);
  expect((await fixture.assistant.executeTool("delegate", args)).ok).toBe(false);
  const followUp = await fixture.orchestrator.dispatchOrder(session.id, "Review the second change");
  await followUp.turnPromise;
  expect(adapter.turns[1]?.prompt).toContain("[ThinnyTT subagent]");
  expect(adapter.turns[1]?.prompt).not.toContain("[ThinnyTT specialist]");
  fixture.orchestrator.updateSubagent(definition.id, { available: false });
  const retired = await fixture.orchestrator.dispatchOrder(session.id, "Review the final change");
  await retired.turnPromise;
  expect(adapter.turns[2]?.prompt).not.toContain("[ThinnyTT subagent]");
  expect(adapter.turns[2]?.subagents).toEqual([]);
});

test("inline subagent arguments carry 0, 1, or 25 definitions", async () => {
  const fixture = await start();
  const project = fixture.project("InlineFixture").record;
  expect(fixture.db.getSettings().subagentContextMode).toBe("all");
  const task = "Review the fixture";
  const adapter = fixture.adapters.claude!;
  const argvSize = (command: string[]) => command.reduce((total, arg) => total + Buffer.byteLength(arg) + 1, 0);
  const benchmark = (comparison: string, count: number, turn: typeof adapter.turns[number], command: string[], flag: number) => {
    if (process.env.THINNY_CONTEXT_BENCHMARK !== "1") return;
    console.log(JSON.stringify({
      comparison,
      definitions: count,
      promptChars: turn.prompt.length,
      adapterArgvBytes: argvSize(command),
      inlineJsonBytes: flag < 0 ? 0 : Buffer.byteLength(command[flag + 1]!),
    }));
  };
  const makeArgs = (turn: typeof adapter.turns[number]) => buildClaudeArgs({
    binaryPath: "/mock/agent", prompt: turn.prompt, model: turn.model, sessionId: "fixture-session", resume: false, subagents: turn.subagents,
  });

  // Exercise the default order flow before any definition exists. It uses ordinary specialist routing.
  const baseline = await fixture.orchestrator.createSession({ projectId: project.id, agentType: "claude", prompt: task });
  await baseline.turnPromise;
  const defaultTurn = adapter.turns.at(-1)!;
  expect(defaultTurn.subagents).toEqual([]);
  const defaultArgs = makeArgs(defaultTurn);
  expect(defaultArgs).not.toContain("--agents");
  benchmark("ordinary-order", 0, defaultTurn, defaultArgs, -1);

  // Every measured delegated case uses the same definition, order, model, and project.
  // At zero, a fake adapter without inline capability isolates the cost of the flag.
  let delegatedPrompt: string | undefined;
  let delegatedModel: string | null | undefined;
  let delegatedAllArgs: string[] = [];
  for (const count of [0, 1, 25]) {
    while (fixture.db.listSubagents().length < Math.max(count, 1)) {
      const index = fixture.db.listSubagents().length + 1;
      fixture.db.createSubagent({
        slug: `reviewer-${index}`, name: `Reviewer ${index}`, description: "Review fixture changes",
        instructions: "Check each changed line.", ...(index === 1 ? { tools: ["Read"], model: "sonnet" } : {}),
      });
    }
    adapter.acceptsInlineSubagents = count > 0;
    const exec = await fixture.assistant.executeTool("delegate", { name: "Reviewer 1", task, project: project.name, agentType: "claude" },
      { skipConfirmPolicy: true });
    expect(exec.ok).toBe(true);
    const turn = adapter.turns.at(-1)!;
    delegatedPrompt ??= turn.prompt;
    delegatedModel ??= turn.model;
    expect(turn.prompt).toBe(delegatedPrompt);
    expect(turn.model).toBe(delegatedModel);
    expect(turn.subagents ?? []).toHaveLength(count);
    const command = makeArgs(turn);
    if (count === 25) delegatedAllArgs = command;
    const flag = command.indexOf("--agents");
    if (count === 0) expect(flag).toBe(-1);
    else {
      expect(flag).toBeGreaterThan(0);
      const inline = JSON.parse(command[flag + 1]!);
      expect(Object.keys(inline)).toHaveLength(count);
      expect(inline["reviewer-1"]).toMatchObject({ tools: ["Read"], model: "sonnet", prompt: "Check each changed line." });
      if (count === 25) expect(inline["reviewer-2"]).toEqual({ description: "Review fixture changes", prompt: "Check each changed line." });
    }
    benchmark("delegated-order", count, turn, command, flag);
  }

  const launchOrdinary = async () => {
    const { turnPromise } = await fixture.orchestrator.createSession({ projectId: project.id, agentType: "claude", prompt: task });
    await turnPromise;
    return adapter.turns.at(-1)!;
  };
  const ordinaryAll = await launchOrdinary();
  expect(ordinaryAll.subagents).toHaveLength(25);
  const allArgs = makeArgs(ordinaryAll);
  benchmark("ordinary-order-all", 25, ordinaryAll, allArgs, allArgs.indexOf("--agents"));
  const updated = await fixture.call("PATCH", "/api/settings", { subagentContextMode: "delegated" });
  expect(updated.status).toBe(200);
  expect((await fixture.call("PATCH", "/api/settings", { subagentContextMode: "invalid" })).status).toBe(400);
  const ordinaryDelegated = await launchOrdinary();
  expect(ordinaryDelegated.prompt).toBe(ordinaryAll.prompt);
  expect(ordinaryDelegated.model).toBe(ordinaryAll.model);
  expect(ordinaryDelegated.subagents).toEqual([]);
  const noArgs = makeArgs(ordinaryDelegated);
  expect(noArgs).not.toContain("--agents");
  expect(argvSize(allArgs) - argvSize(noArgs)).toBe(2_311);
  benchmark("ordinary-order-delegated", 0, ordinaryDelegated, noArgs, -1);

  const delegated = await fixture.assistant.executeTool("delegate", { name: "Reviewer 1", task, project: project.name, agentType: "claude" },
    { skipConfirmPolicy: true });
  expect(delegated.ok).toBe(true);
  const limited = adapter.turns.at(-1)!;
  expect(typeof delegatedPrompt).toBe("string");
  if (delegatedPrompt === undefined || delegatedModel === undefined) throw new Error("Missing delegated benchmark turn");
  expect(limited.prompt).toBe(delegatedPrompt);
  expect(limited.model).toBe(delegatedModel);
  expect(limited.subagents?.map((item) => item.slug)).toEqual(["reviewer-1"]);
  const limitedArgs = makeArgs(limited);
  expect(argvSize(delegatedAllArgs) - argvSize(limitedArgs)).toBe(2_176);
  benchmark("delegated-order-delegated", 1, limited, limitedArgs, limitedArgs.indexOf("--agents"));

  const retired = fixture.db.findSubagentBySlug("reviewer-1")!;
  fixture.orchestrator.updateSubagent(retired.id, { available: false });
  const followUp = await fixture.orchestrator.dispatchOrder((delegated.result as SessionRecord).id, task);
  await followUp.turnPromise;
  expect(adapter.turns.at(-1)?.subagents).toEqual([]);
  fixture.orchestrator.updateSubagent(retired.id, { available: true });
  fixture.orchestrator.updateSettings({ subagentContextMode: "all" });
  fixture.db.createSubagent({ slug: "reviewer-overflow", name: "Reviewer Overflow" });
  const { turnPromise } = await fixture.orchestrator.createSession({ projectId: project.id, agentType: "claude", prompt: "Review overflow" });
  await turnPromise;
  expect(fixture.adapters.claude!.turns.at(-1)?.subagents).toHaveLength(25);
});


test("SQLite keeps the definition and its retirement across a reopen", () => {
  const path = join(home, "subagents.sqlite");
  const original = new ThinnyDatabase(path);
  expect(original.getSettings().subagentContextMode).toBe("all");
  original.updateSettings({ subagentContextMode: "delegated" });
  const created = original.createSubagent({ slug: "fixture", name: "Fixture", tools: ["Read"], skills: ["review"] });
  original.updateSubagent(created.id, { available: false });
  original.close();
  const reopened = new ThinnyDatabase(path);
  try {
    expect(reopened.getSettings().subagentContextMode).toBe("delegated");
    const invalid = "invalid" as unknown as "all";
    expect(reopened.updateSettings({ subagentContextMode: invalid }).subagentContextMode).toBe("delegated");
    expect(reopened.updateSettings({ subagentContextMode: "all" }).subagentContextMode).toBe("all");
    expect(reopened.findSubagentBySlug("fixture")).toMatchObject({
      id: created.id, tools: ["Read"], skills: ["review"], available: false, retiredAt: expect.any(String),
    });
  } finally {
    reopened.close();
  }
});

test("Claude limits the inline JSON by bytes without splitting a definition", () => {
  const prompt = "界".repeat(4_000);
  const subagents = Array.from({ length: 25 }, (_, i) => ({ slug: `agent-${i}`, name: `Agent ${i}`, description: "Fixture", prompt }));
  const command = buildClaudeArgs({ binaryPath: "/mock/agent", prompt: "Fixture", sessionId: "fixture", resume: false, subagents });
  const json = command[command.indexOf("--agents") + 1]!;
  const definitions = JSON.parse(json);
  expect(Buffer.byteLength(json)).toBeLessThanOrEqual(120_000);
  expect(Object.keys(definitions)).toHaveLength(9);
  expect(definitions["agent-8"].prompt).toBe(prompt);
});
