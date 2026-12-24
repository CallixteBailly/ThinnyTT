import { afterEach, expect, test } from "bun:test";
import type { HookFireRecord, HookRecord, ScheduleRun, CommandRecord } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

let server: QuietServer;
afterEach(async () => { await server?.stop(); });

test("the local API reports each missed occurrence once, exposes history and honors both switches", async () => {
  server = await startQuietServer();
  const { call, orchestrator } = server;
  const { record } = server.project("Example");
  const task = orchestrator.schedules.create({
    prompt: "Check project", agentType: "claude", projectId: record.id,
    timing: { kind: "every", everyMinutes: 60 },
  });
  const missed: ScheduleRun = {
    id: "one", scheduleId: task.id, scheduledFor: task.nextRunAt!, sessionId: null,
    status: "skipped", reason: "missed", error: null, createdAt: task.createdAt,
  };
  const draft = { name: "Local check", event: "schedule.missed", conditions: { projectId: record.id } };
  expect((await call("POST", "/api/hooks", { ...draft, action: { kind: "publish" } })).status).toBe(400);
  const ids = [];
  for (const action of [{ kind: "note", text: "Check missed" }, { kind: "notify", text: "Check missed" },
    { kind: "command", command: "printf 'ok'" }]) {
    const response = await call("POST", "/api/hooks", { ...draft, action });
    expect(response.status).toBe(201);
    ids.push(((await response.json()) as { hook: HookRecord }).hook.id);
  }
  expect(((await (await call("GET", "/api/hooks")).json()) as { hooks: HookRecord[] }).hooks).toHaveLength(3);
  const deliver = async (scheduledFor: string) => {
    orchestrator.hooks.scheduleEvent(task, { ...missed, scheduledFor });
    await orchestrator.hooks.settle();
  };
  await deliver(task.nextRunAt!);
  await deliver(task.nextRunAt!);
  for (const id of ids) {
    const { fires } = await (await call("GET", "/api/hooks/" + id)).json() as { fires: HookFireRecord[] };
    expect(fires).toHaveLength(1);
    expect(fires[0]!.outcome.ok).toBe(true);
    if (fires[0]!.outcome.kind === "command") expect(fires[0]!.outcome.output).toBe("ok");
  }
  expect((await call("PATCH", "/api/settings", { hooksEnabled: "off" })).status).toBe(400);
  expect((await call("PATCH", "/api/settings", { hooksEnabled: false })).status).toBe(200);
  await deliver("off");
  expect(orchestrator.db.automations.hooks().map(row => row.firedCount)).toEqual([1, 1, 1]);
  await call("PATCH", "/api/settings", { hooksEnabled: true });
  await call("PATCH", "/api/hooks/" + ids[0], { enabled: false });
  await deliver("next");
  expect(orchestrator.db.automations.hook(ids[0]!)?.firedCount).toBe(1);
  expect(orchestrator.db.automations.hook(ids[1]!)?.firedCount).toBe(2);
  expect((await call("DELETE", "/api/hooks/" + ids[0])).status).toBe(200);
  expect((await call("GET", "/api/hooks/" + ids[0])).status).toBe(404);
});

test("commands share the composer endpoint with the original nine and support editing and deletion", async () => {
  server = await startQuietServer();
  const { call, orchestrator } = server;
  const catalog = async () => ((await (await call("GET", "/api/commands")).json()) as { commands: Array<{ name: string; usage: string; description: string; custom?: boolean }> }).commands;
  const before = await catalog();
  expect(before).toHaveLength(9);
  expect((await call("POST", "/api/commands", { name: "help", template: "replace" })).status).toBe(400);
  expect((await call("POST", "/api/commands/import", { path: "not-an-item" })).status).toBe(404);
  const response = await call("POST", "/api/commands", { name: "test", template: "Review {args}" });
  expect(response.status).toBe(201);
  const { command } = await response.json() as { command: CommandRecord };
  expect(await catalog()).toEqual([...before, { ...command, custom: true, usage: "/test" }]);
  const path = "/api/commands/" + command.id;
  expect((await call("PATCH", path, { template: "Inspect {1}" })).status).toBe(200);
  const { record } = server.project("Test");
  const { session } = await orchestrator.createSession({ projectId: record.id, agentType: "claude" });
  const sent = await call("POST", "/api/sessions/" + session.id + "/commands", { text: "/test file" });
  expect(await sent.json()).toMatchObject({ handled: true, ok: true, name: "test" });
  expect(server.adapters.claude!.turns[0]?.prompt).toContain("Inspect file");
  expect((await call("DELETE", path)).status).toBe(200);
  expect(await catalog()).toEqual(before);
});
