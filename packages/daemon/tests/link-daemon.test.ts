import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NotifyPayload, RemoteAccessPayload, RemoteDeviceView } from "@thinnytt/shared";
import { QuietAdapter } from "./support/quietServer";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

/** TEST-NET-1: an address of documentation, never a machine. */
const ADDRESS = "192.0.2.10";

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

interface Built {
  db: ThinnyDatabase;
  handle: DaemonServerHandle;
}

/** A daemon on an empty database whose second ear says one address of documentation. */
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
  uiDir = mkdtempSync(join(tmpdir(), "thinny-link-daemon-"));
  writeFileSync(join(uiDir, "index.html"), "<!doctype html><title>console marker</title>");
  handle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    computerUseSocket: false,
    remoteHostname: "127.0.0.1",
    remoteAddresses: () => [ADDRESS],
    uiDir,
    orchestrator,
  });
  return { db, handle };
}

const loopback = (server: Built) => `http://127.0.0.1:${server.handle.port}`;
const owner = (server: Built): Record<string, string> => ({ Authorization: `Bearer ${server.handle.token}` });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function overview(server: Built): Promise<RemoteAccessPayload> {
  const body = (await (await fetch(`${loopback(server)}/api/remote`, { headers: owner(server) })).json()) as { remote: RemoteAccessPayload };
  return body.remote;
}

/** Asks the Mac for a code. */
async function askCode(server: Built): Promise<string> {
  const body = (await (await fetch(`${loopback(server)}/api/remote`, { method: "POST", headers: owner(server) })).json()) as { remote: RemoteAccessPayload };
  const code = body.remote.pairing?.code ?? "";
  expect(code).toMatch(/^[0-9]{6}$/);
  return code;
}

interface Phone {
  port: number;
  token: string;
  deviceId: string;
}

/** Opens the second ear and links a phone to it. */
async function linkedPhone(server: Built, name: string): Promise<Phone> {
  const port = await server.handle.remote.start(0);
  const code = await askCode(server);
  const response = await fetch(`http://127.0.0.1:${port}/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, name }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { deviceToken: string; device: { id: string } };
  return { port, token: body.deviceToken, deviceId: body.device.id };
}

/** A socket of a phone, opened with its token in the header, as the application does. */
function openSocket(phone: Phone): { socket: WebSocket; frames: NotifyPayload[]; others: number; opened: Promise<void> } {
  const frames: NotifyPayload[] = [];
  let others = 0;
  let sayOpened: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    sayOpened = resolve;
  });
  // Bun reads the headers of the options; the DOM type of the lib knows the array of protocols alone.
  const socket = new WebSocket(`ws://127.0.0.1:${phone.port}/ws`, { headers: { Authorization: `Bearer ${phone.token}` } } as never);
  socket.addEventListener("open", () => sayOpened());
  socket.addEventListener("message", (event) => {
    const frame = JSON.parse(typeof event.data === "string" ? event.data : String(event.data)) as { type: string; payload?: NotifyPayload };
    // The snapshot is the broadcast every socket receives on open: the device is meant to read it.
    if (frame.type === "snapshot") return;
    if (frame.type === "notify" && frame.payload) frames.push(frame.payload);
    else others += 1;
  });
  return { socket, frames, others, opened };
}

describe("the device on the link", () => {
  test("the Mac sees a device connected while a socket of that device is open, and that one alone", async () => {
    const server = await build();
    const first = await linkedPhone(server, "Telephone de test");
    const second = await linkedPhone(server, "Montre de test");
    const link = openSocket(first);
    await link.opened;
    await wait(150);
    const devices = (await overview(server)).devices as RemoteDeviceView[];
    expect(devices.find((device) => device.id === first.deviceId)?.connected).toBe(true);
    expect(devices.find((device) => device.id === second.deviceId)?.connected).toBe(false);
    link.socket.close();
    await wait(250);
    const after = (await overview(server)).devices as RemoteDeviceView[];
    expect(after.find((device) => device.id === first.deviceId)?.connected).toBe(false);
  });

  test("a message reaches the sockets of one device alone and says how many received it", async () => {
    const server = await build();
    const mine = await linkedPhone(server, "Telephone de test");
    const other = await linkedPhone(server, "Montre de test");
    const first = openSocket(mine);
    const second = openSocket(mine);
    const elsewhere = openSocket(other);
    await Promise.all([first.opened, second.opened, elsewhere.opened]);
    await wait(150);
    const response = await fetch(`${loopback(server)}/api/remote/devices/${mine.deviceId}/notify`, {
      method: "POST",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: JSON.stringify({ title: "ThinnyTT", body: "Message d'essai" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: 2 });
    await wait(250);
    expect(first.frames.length).toBe(1);
    expect(second.frames.length).toBe(1);
    expect(elsewhere.frames.length).toBe(0);
    expect(first.frames[0]?.title).toBe("ThinnyTT");
    expect(first.frames[0]?.body).toBe("Message d'essai");
    expect(Number.isNaN(Date.parse(first.frames[0]?.at ?? ""))).toBe(false);
    // No frame that is not a broadcast of opening or a message meant for the device.
    expect(first.others).toBe(0);
    expect(second.others).toBe(0);
    expect(elsewhere.others).toBe(0);
    first.socket.close();
    second.socket.close();
    elsewhere.socket.close();
  });

  test("a phone cannot send it, an unknown device is refused, a body too long is refused", async () => {
    const server = await build();
    const phone = await linkedPhone(server, "Telephone de test");
    const refused = await fetch(`http://127.0.0.1:${phone.port}/api/remote/devices/${phone.deviceId}/notify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${phone.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "ThinnyTT", body: "" }),
    });
    expect(refused.status).toBe(403);
    const unknown = await fetch(`${loopback(server)}/api/remote/devices/00000000-0000-4000-8000-000000000000/notify`, {
      method: "POST",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: JSON.stringify({ title: "ThinnyTT", body: "" }),
    });
    expect(unknown.status).toBe(404);
    const tooLong = await fetch(`${loopback(server)}/api/remote/devices/${phone.deviceId}/notify`, {
      method: "POST",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: JSON.stringify({ title: "x".repeat(81), body: "" }),
    });
    expect(tooLong.status).toBe(400);
  });

  test("an unreadable body of the notify route is refused and not answered as a fault of the daemon", async () => {
    const server = await build();
    const phone = await linkedPhone(server, "Telephone de test");
    const response = await fetch(`${loopback(server)}/api/remote/devices/${phone.deviceId}/notify`, {
      method: "POST",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: '{"title": "ThinnyTT", broken',
    });
    expect(response.status).toBe(400);
    expect((await response.json() as { error?: unknown }).error).toBeString();
  });

  test("the link of pairing names the scheme of the application, the base and the waiting code", async () => {
    const server = await build();
    const port = await server.handle.remote.start(0);
    expect((await overview(server)).pairingLink).toBeNull();
    const code = await askCode(server);
    expect((await overview(server)).pairingLink).toBe(`thinnytt://pair?base=${encodeURIComponent(`http://${ADDRESS}:${port}`)}&code=${code}`);
    // The code is spent by a pairing: the link goes with it.
    const response = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, name: "Telephone de test" }),
    });
    expect(response.status).toBe(200);
    expect((await overview(server)).pairingLink).toBeNull();
  });
});

describe("the on and off of a task from a phone", () => {
  /** The task of the scenario, made on the first ear by the owner; answers its id. */
  async function plannedTask(server: Built): Promise<string> {
    const response = await fetch(`${loopback(server)}/api/schedules`, {
      method: "POST",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Veille du matin",
        prompt: "Lis le journal du jardin.",
        agentType: "claude",
        timing: { kind: "every", everyMinutes: 60 },
      }),
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as { schedule: { id: string } };
    return body.schedule.id;
  }

  /** A phone asks the second ear for the switch of one task. */
  const switched = (server: Built, phone: Phone, id: string, body: string): Promise<Response> =>
    fetch(`http://127.0.0.1:${phone.port}/api/schedules/${id}/enabled`, {
      method: "POST",
      headers: { Authorization: `Bearer ${phone.token}`, "Content-Type": "application/json" },
      body,
    });

  /** How the Mac reads the switch of one of its tasks. */
  const readEnabled = async (server: Built, id: string): Promise<boolean | undefined> => {
    const body = (await (await fetch(`${loopback(server)}/api/schedules`, { headers: owner(server) })).json()) as {
      schedules: Array<{ id: string; enabled: boolean }>;
    };
    return body.schedules.find((schedule) => schedule.id === id)?.enabled;
  };

  test("a phone turns a task off and on again, and the Mac sees it", async () => {
    const server = await build();
    const phone = await linkedPhone(server, "Telephone de test");
    const id = await plannedTask(server);
    const off = await switched(server, phone, id, JSON.stringify({ enabled: false }));
    expect(off.status).toBe(200);
    expect(((await off.json()) as { schedule: { enabled: boolean } }).schedule.enabled).toBe(false);
    expect(await readEnabled(server, id)).toBe(false);
    const on = await switched(server, phone, id, JSON.stringify({ enabled: true }));
    expect(on.status).toBe(200);
    expect(((await on.json()) as { schedule: { enabled: boolean } }).schedule.enabled).toBe(true);
    expect(await readEnabled(server, id)).toBe(true);
  });

  test("a body without a boolean is refused and changes nothing, an unknown task is not found, a stranger is not let in", async () => {
    const server = await build();
    const phone = await linkedPhone(server, "Telephone de test");
    const id = await plannedTask(server);
    for (const body of ["{}", JSON.stringify({ enabled: "false" }), '{"enabled": false, broken']) {
      const refused = await switched(server, phone, id, body);
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { error?: unknown }).error).toBeString();
    }
    expect(await readEnabled(server, id)).toBe(true);
    const unknown = await switched(server, phone, "00000000-0000-4000-8000-000000000000", JSON.stringify({ enabled: false }));
    expect(unknown.status).toBe(404);
    const stranger = await fetch(`http://127.0.0.1:${phone.port}/api/schedules/${id}/enabled`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(stranger.status).toBe(401);
  });

  test("an id that cannot be read is refused by the two doors, and the console refuses a body it cannot read", async () => {
    const server = await build();
    const phone = await linkedPhone(server, "Telephone de test");
    await plannedTask(server);
    // The id holds an escape that does not close: a refusal of the ask, not a fault of the daemon.
    const refused = await switched(server, phone, "%2", JSON.stringify({ enabled: false }));
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error?: unknown }).error).toBe("Bad schedule id");
    const patchId = await fetch(`${loopback(server)}/api/schedules/%2`, {
      method: "PATCH",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(patchId.status).toBe(400);
    expect(((await patchId.json()) as { error?: unknown }).error).toBe("Bad schedule id");
    // A message the daemon cannot read is a refusal of the caller on the console door too.
    const patchBody = await fetch(`${loopback(server)}/api/schedules/00000000-0000-4000-8000-000000000000`, {
      method: "PATCH",
      headers: { ...owner(server), "Content-Type": "application/json" },
      body: '{"enabled": false, broken',
    });
    expect(patchBody.status).toBe(400);
    expect(((await patchBody.json()) as { error?: unknown }).error).toBe("Invalid body");
  });
});
