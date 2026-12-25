import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type GlancePayload, type RemoteAccessPayload } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import {
  DEVICE_TOKEN_PREFIX,
  PAIRING_ATTEMPTS,
  PAIRING_TTL_MS,
  RemoteAccess,
  cleanDeviceName,
  generatePairingCode,
  hashToken,
  isRemotePathAllowed,
  localAddresses,
} from "../src/remote-access";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

/** An agent that answers at once: the orders of these tests start nothing real. */
class QuietAdapter implements AgentAdapter {
  public agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: "native-1", outputText: "Done", summary: "Done" }),
    };
  }
}

interface Built {
  db: ThinnyDatabase;
  handle: DaemonServerHandle;
}

let orchestrator: ThinnyOrchestrator | null = null;
let handle: DaemonServerHandle | null = null;
let uiDir = "";

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  if (uiDir) {
    rmSync(uiDir, { recursive: true, force: true });
    uiDir = "";
  }
});

/** A daemon on an empty database, its second ear closed, its console a single page. */
async function build(): Promise<Built> {
  const db = new ThinnyDatabase(":memory:");
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: {
      claude: new QuietAdapter("claude"),
      zcode: new QuietAdapter("zcode"),
      hermes: new QuietAdapter("hermes"),
    },
  });
  await orchestrator.init();
  uiDir = mkdtempSync(join(tmpdir(), "thinny-remote-ui-"));
  writeFileSync(join(uiDir, "index.html"), "<!doctype html><title>console marker</title>");
  // The second ear is kept to this machine: nothing of these tests listens on the network.
  handle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    computerUseSocket: false,
    remoteHostname: "127.0.0.1",
    uiDir,
    orchestrator,
  });
  return { db, handle };
}

const loopback = (server: Built) => `http://127.0.0.1:${server.handle.port}`;

/** The headers of the owner on the Mac. The token is read from the handle, never written in a test. */
function owner(server: Built): Record<string, string> {
  return { Authorization: `Bearer ${server.handle.token}` };
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** Asks the Mac for a code, as the settings of the console do. */
async function askCode(server: Built): Promise<string> {
  const body = await json<{ remote: RemoteAccessPayload }>(
    await fetch(`${loopback(server)}/api/remote`, { method: "POST", headers: owner(server) }),
  );
  expect(body.remote.pairing?.code).toMatch(/^[0-9]{6}$/);
  return body.remote.pairing?.code ?? "";
}

/** Opens the second ear on a free port and links a phone to it. */
async function linkedPhone(server: Built, name = "Téléphone de test"): Promise<{ port: number; token: string; deviceId: string }> {
  const port = await server.handle.remote.start(0);
  const code = await askCode(server);
  const response = await fetch(`http://127.0.0.1:${port}/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, name }),
  });
  expect(response.status).toBe(200);
  const body = await json<{ deviceToken: string; device: { id: string } }>(response);
  return { port, token: body.deviceToken, deviceId: body.device.id };
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const port = probe.port ?? 0;
  probe.stop(true);
  return port;
}

/** What a socket of a phone receives first, or null when it never opens. */
function firstSocketMessage(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      resolve(null);
    }, 4000);
    socket.addEventListener("message", (event) => {
      clearTimeout(timer);
      const data = (event as MessageEvent).data;
      socket.close();
      resolve(typeof data === "string" ? data : String(data));
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

/** A code that is surely not the one shown. */
function otherCode(code: string): string {
  return code === "000000" ? "111111" : "000000";
}

describe("The rules of the second ear", () => {
  test("let a phone act as the owner, and keep the Mac its secrets and its settings", () => {
    for (const [method, path] of [
      ["GET", "/api/state"],
      ["POST", "/api/sessions"],
      ["POST", "/api/assistant/message"],
      ["POST", "/api/computer-use/action"],
      ["POST", "/api/approvals/abc/resolve"],
      ["GET", "/api/settings"],
      ["GET", "/api/usage"],
    ] as const) {
      expect(isRemotePathAllowed(method, path)).toBe(true);
    }
    for (const [method, path] of [
      ["PATCH", "/api/settings"],
      ["GET", "/api/remote"],
      ["POST", "/api/remote"],
      ["DELETE", "/api/remote/devices/abc"],
      ["PUT", "/api/assistant-key"],
      ["DELETE", "/api/assistant-key"],
      ["GET", "/api/connectors/linear"],
      ["GET", "/api/usage/export"],
      ["PUT", "/api/usage/limit"],
      ["GET", "/api/assistant/memory/export"],
      ["POST", "/api/assistant/memory/import"],
      ["POST", "/api/computer-use/permissions"],
    ] as const) {
      expect(isRemotePathAllowed(method, path)).toBe(false);
    }
  });

  test("refuses the branches and the project itself from a phone, and leaves the other writes to it", () => {
    expect(isRemotePathAllowed("POST", "/api/projects/p1/branches")).toBe(false);
    expect(isRemotePathAllowed("POST", "/api/projects/p1/branches/switch")).toBe(false);
    expect(isRemotePathAllowed("DELETE", "/api/projects/p1/branches/feat%2Fx")).toBe(false);
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1")).toBe(false);
    expect(isRemotePathAllowed("GET", "/api/projects/p1/branches")).toBe(true);
    expect(isRemotePathAllowed("POST", "/api/projects/p1/report")).toBe(true);
  });

  test("lets a phone write the actions, and nothing else of a project", () => {
    expect(isRemotePathAllowed("POST", "/api/projects/p1/actions")).toBe(true);
    expect(isRemotePathAllowed("POST", "/api/actions/a1/move")).toBe(true);
    expect(isRemotePathAllowed("POST", "/api/actions/a1/launch")).toBe(true);
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1")).toBe(false);
  });

  test("a phone reads the inventory and never asks a refresh", () => {
    expect(isRemotePathAllowed("GET", "/api/harness")).toBe(true);
    expect(isRemotePathAllowed("GET", "/api/harness/file?path=%2Ftmp%2Fx.md")).toBe(true);
    expect(isRemotePathAllowed("POST", "/api/harness/refresh")).toBe(false);
  });

  test("refuses the scope of the skills and the specialists from a phone", () => {
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1/skills")).toBe(false);
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1/skills/")).toBe(false);
    expect(isRemotePathAllowed("PUT", "/api/projects/p1/skills/notes")).toBe(false);
    expect(isRemotePathAllowed("POST", "/api/specialists")).toBe(false);
    expect(isRemotePathAllowed("PATCH", "/api/specialists/s1")).toBe(false);
    expect(isRemotePathAllowed("GET", "/api/specialists")).toBe(true);
    expect(isRemotePathAllowed("GET", "/api/projects/p1/skills/content?name=tdd-workflow")).toBe(true);
    expect(isRemotePathAllowed("GET", "/api/projects/p1/skills/usage")).toBe(true);
  });

  test("lets a phone preview an order and read the context files, and never write the instructions", () => {
    expect(isRemotePathAllowed("POST", "/api/projects/p1/preview-order")).toBe(true);
    expect(isRemotePathAllowed("GET", "/api/projects/p1/context-files")).toBe(true);
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1")).toBe(false);
  });

  test("write a code of six digits, each as likely as the other", () => {
    expect(generatePairingCode(() => 0)).toBe("000000");
    expect(generatePairingCode(() => 0.999999)).toBe("999999");
    expect(generatePairingCode(() => 0.5)).toBe("500000");
  });

  test("keep a phone by a short clean name, and give one to a phone that sent none", () => {
    expect(cleanDeviceName("  Mon   téléphone ")).toBe("Mon téléphone");
    expect(cleanDeviceName("x".repeat(100))).toHaveLength(60);
    expect(cleanDeviceName("   ")).toBe("Phone");
    expect(cleanDeviceName(42)).toBe("Phone");
  });

  test("keep of a token its hash alone", () => {
    const hash = hashToken("tdv_something");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("tdv_something-else")).not.toBe(hash);
  });

  test("know the addresses of the machine a phone could type", () => {
    for (const address of localAddresses()) expect(address).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  });
});

describe("The second ear of the daemon", () => {
  test("stays closed until the settings open it, then follows them", async () => {
    const server = await build();
    expect(server.handle.remote.listening).toBe(false);
    const closed = await json<{ remote: RemoteAccessPayload }>(await fetch(`${loopback(server)}/api/remote`, { headers: owner(server) }));
    expect(closed.remote.enabled).toBe(false);
    expect(closed.remote.addresses).toEqual([]);
    expect(closed.remote.pairing).toBeNull();
    expect(closed.remote.devices).toEqual([]);

    // No code while the ear is closed: there would be no door to knock at.
    const refused = await fetch(`${loopback(server)}/api/remote`, { method: "POST", headers: owner(server) });
    expect(refused.status).toBe(409);

    const port = await freePort();
    const opened = await fetch(`${loopback(server)}/api/settings`, {
      method: "PATCH",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: JSON.stringify({ remoteAccessEnabled: true, remoteAccessPort: port }),
    });
    expect(opened.status).toBe(200);
    expect(server.handle.remote.listening).toBe(true);
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
    const open = await json<{ remote: RemoteAccessPayload }>(await fetch(`${loopback(server)}/api/remote`, { headers: owner(server) }));
    expect(open.remote.enabled).toBe(true);
    expect(open.remote.port).toBe(port);
    expect(open.remote.addresses.length).toBe(localAddresses().length);
    for (const address of open.remote.addresses) {
      expect(address.endsWith(`:${port}/pair`)).toBe(true);
      expect(address.startsWith("http://")).toBe(true);
    }

    const shut = await fetch(`${loopback(server)}/api/settings`, {
      method: "PATCH",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: JSON.stringify({ remoteAccessEnabled: false }),
    });
    expect(shut.status).toBe(200);
    expect(server.handle.remote.listening).toBe(false);
    await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow();
  });

  test("say it on the error output, and keep serving, when the port is taken", async () => {
    const server = await build();
    const taken = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("occupied") });
    const port = taken.port ?? 0;
    const said: string[] = [];
    const original = console.error;
    console.error = (message: string) => said.push(message);
    let changed = true;
    try {
      changed = await server.handle.remote.sync({
        remoteAccessEnabled: true,
        remoteAccessPort: port,
        remoteAccessTlsCert: "",
        remoteAccessTlsKey: "",
      });
    } finally {
      console.error = original;
      taken.stop(true);
    }
    expect(changed).toBe(false);
    expect(server.handle.remote.listening).toBe(false);
    expect(said.some((line) => line.includes("[remote]"))).toBe(true);
    // The first ear never noticed.
    expect((await fetch(`${loopback(server)}/api/state`, { headers: owner(server) })).status).toBe(200);
  });

  test("let nothing in without the token of a phone", async () => {
    const server = await build();
    const port = await server.handle.remote.start(0);
    const base = `http://127.0.0.1:${port}`;

    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/api/state`)).status).toBe(401);
    // The token of the daemon is not a phone: it never crosses the network, and would open nothing here.
    expect((await fetch(`${base}/api/state`, { headers: owner(server) })).status).toBe(401);
    expect((await fetch(`${base}/api/state`, { headers: { Authorization: `Bearer ${DEVICE_TOKEN_PREFIX}made-up` } })).status).toBe(401);
    // The hooks are for the agents of this Mac.
    const hook = await fetch(`${base}/hooks/agent`, {
      method: "POST",
      headers: { "X-Thinny-Hook-Secret": server.handle.hookSecret, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(hook.status).toBe(401);
  });

  test("link a phone with the code shown on the Mac, once", async () => {
    const server = await build();
    const port = await server.handle.remote.start(0);
    const before = Date.now();
    const code = await askCode(server);
    const shown = await json<{ remote: RemoteAccessPayload }>(await fetch(`${loopback(server)}/api/remote`, { headers: owner(server) }));
    const shownFor = Date.parse(shown.remote.pairing?.expiresAt ?? "") - before;
    expect(shownFor).toBeGreaterThanOrEqual(PAIRING_TTL_MS - 1000);
    expect(shownFor).toBeLessThanOrEqual(PAIRING_TTL_MS + 1000);

    const wrong = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: otherCode(code), name: "Nobody" }),
    });
    expect(wrong.status).toBe(401);

    const linked = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, name: "  Mon   téléphone " }),
    });
    expect(linked.status).toBe(200);
    const { deviceToken, device } = await json<{ deviceToken: string; device: { id: string; name: string } }>(linked);
    expect(deviceToken.startsWith(DEVICE_TOKEN_PREFIX)).toBe(true);
    expect(device.name).toBe("Mon téléphone");

    // The same code again opens nothing, whoever sends it.
    const again = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, name: "Someone else" }),
    });
    expect(again.status).toBe(401);

    // The Mac lists the phone, and never reads back its token.
    const list = await fetch(`${loopback(server)}/api/remote`, { headers: owner(server) });
    const text = await list.text();
    expect(text).not.toContain(deviceToken);
    expect(text).not.toContain(hashToken(deviceToken));
    const parsed = JSON.parse(text) as { remote: RemoteAccessPayload };
    expect(parsed.remote.pairing).toBeNull();
    expect(parsed.remote.devices.map((item) => item.name)).toEqual(["Mon téléphone"]);
    expect(server.db.findRemoteDeviceByTokenHash(hashToken(deviceToken))?.id).toBe(device.id);
    expect(JSON.stringify(server.db.listRemoteDevices())).not.toContain(deviceToken);
  });

  test("refuse the sixth try from one address, right code or not", async () => {
    const server = await build();
    const port = await server.handle.remote.start(0);
    const code = await askCode(server);
    for (let tries = 0; tries < PAIRING_ATTEMPTS; tries += 1) {
      const wrong = await fetch(`http://127.0.0.1:${port}/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: otherCode(code) }),
      });
      expect(wrong.status).toBe(401);
    }
    const sixth = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    expect(sixth.status).toBe(429);

    // A code asked for again starts the count over, and the right code links.
    const fresh = await askCode(server);
    const linked = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: fresh }),
    });
    expect(linked.status).toBe(200);
    expect(server.db.listRemoteDevices().map((item) => item.name)).toEqual(["Phone"]);
  });

  test("forget a code two minutes after it was shown", async () => {
    const db = new ThinnyDatabase(":memory:");
    let now = Date.parse("2026-12-15T20:00:00.000Z");
    const remote = new RemoteAccess({
      db,
      upstream: { port: 1, token: "unused", answer: () => new Response("unused") },
      port: 0,
      hostname: "127.0.0.1",
      now: () => now,
    });
    const port = await remote.start(0);
    const { code } = remote.issuePairingCode();
    now += PAIRING_TTL_MS + 1;
    expect(remote.overview().pairing).toBeNull();
    const late = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    expect(late.status).toBe(401);
    expect(db.listRemoteDevices()).toEqual([]);
    await remote.stop();
  });

  test("refuse a body that is not the one of the page", async () => {
    const server = await build();
    const port = await server.handle.remote.start(0);
    await askCode(server);
    const notJson = await fetch(`http://127.0.0.1:${port}/pair`, { method: "POST", body: "code=123456" });
    expect(notJson.status).toBe(400);
    const tooLong = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      body: JSON.stringify({ code: "123456", name: "x".repeat(5000) }),
    });
    expect(tooLong.status).toBe(413);
    expect(server.db.listRemoteDevices()).toEqual([]);
  });

  test("let a paired phone work as the owner, minus what is kept for the Mac", async () => {
    const server = await build();
    const { port, token } = await linkedPhone(server);
    const base = `http://127.0.0.1:${port}`;
    const asPhone = { Authorization: `Bearer ${token}` };

    const state = await fetch(`${base}/api/state`, { headers: asPhone });
    expect(state.status).toBe(200);
    expect(Object.keys(await json<Record<string, unknown>>(state))).toContain("sessions");
    expect((await fetch(`${base}/api/settings`, { headers: asPhone })).status).toBe(200);
    // The token of a phone passes in the query too: it is how a socket presents it.
    expect((await fetch(`${base}/api/state?token=${encodeURIComponent(token)}`)).status).toBe(200);

    // An order with a body crosses whole.
    const created = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: { ...asPhone, "Content-Type": "application/json" },
      body: JSON.stringify({ agentType: "claude", title: "Depuis le téléphone" }),
    });
    expect(created.status).toBeLessThan(300);
    const session = await json<{ session?: { id: string }; id?: string }>(created);
    const sessionId = session.session?.id ?? session.id ?? "";
    expect(sessionId.length).toBeGreaterThan(0);
    expect(server.db.getSession(sessionId)?.title).toBe("Depuis le téléphone");

    for (const [method, path] of [
      ["PATCH", "/api/settings"],
      ["DELETE", "/api/assistant-key"],
      ["GET", "/api/remote"],
      ["POST", "/api/remote"],
      ["GET", "/api/connectors/linear"],
    ] as const) {
      const refused = await fetch(`${base}${path}`, {
        method,
        headers: { ...asPhone, "Content-Type": "application/json" },
        body: method === "GET" ? undefined : JSON.stringify({ remoteAccessEnabled: false }),
      });
      expect([method, path, refused.status]).toEqual([method, path, 403]);
    }

    // The phone is written down as seen.
    const list = await json<{ remote: RemoteAccessPayload }>(await fetch(`${loopback(server)}/api/remote`, { headers: owner(server) }));
    expect(list.remote.devices[0]?.lastSeenAt).not.toBeNull();
  });

  test("let a paired phone read the glance, and no one without a token", async () => {
    const server = await build();
    const { port, token } = await linkedPhone(server);
    const base = `http://127.0.0.1:${port}`;

    // The rules of the ear already let a GET through: the glance is read, never written.
    expect(isRemotePathAllowed("GET", "/api/glance")).toBe(true);
    expect((await fetch(`${base}/api/glance`)).status).toBe(401);

    const response = await fetch(`${base}/api/glance`, { headers: { Authorization: `Bearer ${token}` } });
    expect(response.status).toBe(200);
    const body = await json<GlancePayload>(response);
    expect(Object.keys(body)).toEqual(["generatedAt", "running", "waiting", "failed", "last", "nextRun"]);
    // What the phone reads is what the first ear would answer.
    const direct = await json<GlancePayload>(
      await fetch(`${loopback(server)}/api/glance`, { headers: owner(server) }),
    );
    expect(body).toEqual({ ...direct, generatedAt: body.generatedAt });
  });

  test("cut a phone the owner revoked, and only that one", async () => {
    const server = await build();
    const first = await linkedPhone(server, "Premier");
    const second = await linkedPhone(server, "Second");
    const base = `http://127.0.0.1:${first.port}`;

    const revoked = await fetch(`${loopback(server)}/api/remote/devices/${first.deviceId}`, { method: "DELETE", headers: owner(server) });
    expect(revoked.status).toBe(200);
    const list = await json<{ remote: RemoteAccessPayload }>(revoked);
    expect(list.remote.devices.find((item) => item.id === first.deviceId)?.revokedAt).not.toBeNull();
    expect(list.remote.devices.find((item) => item.id === second.deviceId)?.revokedAt).toBeNull();

    expect((await fetch(`${base}/api/state`, { headers: { Authorization: `Bearer ${first.token}` } })).status).toBe(401);
    expect((await fetch(`${base}/api/state`, { headers: { Authorization: `Bearer ${second.token}` } })).status).toBe(200);

    // Revoking twice changes nothing and is still answered.
    const twice = await fetch(`${loopback(server)}/api/remote/devices/${first.deviceId}`, { method: "DELETE", headers: owner(server) });
    expect(twice.status).toBe(200);
  });

  test("pipe the socket of a phone to the first ear", async () => {
    const server = await build();
    const { port, token } = await linkedPhone(server);
    const first = await firstSocketMessage(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
    expect(first).not.toBeNull();
    expect(JSON.parse(first ?? "{}").type).toBe("snapshot");
    // No token, no socket.
    expect(await firstSocketMessage(`ws://127.0.0.1:${port}/ws`)).toBeNull();
  });

  test("serve the page that links a phone, and the console, without a token", async () => {
    const server = await build();
    const port = await server.handle.remote.start(0);
    const base = `http://127.0.0.1:${port}`;

    const page = await fetch(`${base}/pair`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(page.headers.get("cache-control")).toBe("no-store");
    const html = await page.text();
    expect(html).toContain('data-t="title"');
    expect(html).toContain('<script src="/pair.js"></script>');
    for (const banned of ["\u2014", "\u2019"]) expect(html).not.toContain(banned);

    const script = await fetch(`${base}/pair.js`);
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toContain("application/javascript");
    const source = await script.text();
    expect(source).toContain('"thinnytt_device_token"');
    expect(source).toContain("Entre le code affiché sur ton Mac");
    expect(source).toContain("Link this phone");

    // The two routes of the page are not doors for the other methods.
    expect((await fetch(`${base}/pair.js`, { method: "POST" })).status).toBe(404);
    expect((await fetch(`${base}/pair`, { method: "PUT" })).status).toBe(404);

    const console = await fetch(`${base}/`);
    expect(console.status).toBe(200);
    expect(await console.text()).toContain("console marker");
    // The pages of the console are not readable sideways: the guards of the first ear hold.
    expect([403, 404]).toContain((await fetch(`${base}/..%2f..%2fetc/passwd`)).status);

    // The page that links a phone exists on the second ear alone.
    const onLoopback = await fetch(`${loopback(server)}/pair`);
    expect(await onLoopback.text()).not.toContain('data-t="title"');
  });

  test("close with the daemon", async () => {
    const server = await build();
    const { port } = await linkedPhone(server);
    await server.handle.stop();
    handle = null;
    await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow();
  });

  test("stay closed altogether when the daemon is told to", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ remoteAccessEnabled: true });
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: { claude: new QuietAdapter("claude") } });
    await orchestrator.init();
    handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      computerUseSocket: false,
      remoteHostname: "127.0.0.1",
      remoteAccess: false,
      orchestrator,
    });
    const server: Built = { db, handle };
    expect(handle.remote.listening).toBe(false);
    const shown = await json<{ remote: RemoteAccessPayload }>(await fetch(`${loopback(server)}/api/remote`, { headers: owner(server) }));
    expect(shown.remote.enabled).toBe(false);
  });
});
