import { afterEach, expect, test } from "bun:test";
import type { HookRecord, ServerEvent } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

let server: QuietServer;
let socket: WebSocket;
afterEach(async () => {
  socket?.close();
  await server?.stop();
});

test("the WebSocket invalidates hook views after committed changes and outcomes", async () => {
  server = await startQuietServer();
  const events: ServerEvent[] = [];
  const url = new URL("/ws", server.baseUrl);
  url.protocol = "ws:";
  url.searchParams.set("token", server.headers.Authorization.replace("Bearer ", ""));
  socket = new WebSocket(url);
  socket.onmessage = (message) => events.push(JSON.parse(String(message.data)) as ServerEvent);
  const until = async (predicate: () => boolean) => {
    const deadline = performance.now() + 2000;
    while (!predicate() && performance.now() < deadline) await Bun.sleep(1);
    expect(predicate()).toBe(true);
  };
  await until(() => events.some((event) => event.type === "snapshot"));
  const response = await server.call("POST", "/api/hooks", {
    name: "Remember completion", event: "session.completed", action: { kind: "note", text: "Recorded locally" },
  });
  expect(response.status).toBe(201);
  const { hook } = await response.json() as { hook: HookRecord };
  const changes = () => events.filter((event) => event.type === "hooks.updated");
  await until(() => changes().length === 1);
  server.orchestrator.hooks.trigger(hook.event, {
    agentType: "claude", session: null, projectId: null, key: "one", summary: "Done",
  });
  await server.orchestrator.hooks.settle();
  await until(() => changes().length === 3);
  expect(server.db.automations.fires(hook.id)[0]?.outcome.ok).toBe(true);
  await server.call("DELETE", "/api/hooks/" + hook.id);
  await until(() => changes().length === 4);
  expect(changes()).toEqual(Array.from({ length: 4 }, () => ({
    type: "hooks.updated", payload: { hookId: hook.id },
  })));
});
