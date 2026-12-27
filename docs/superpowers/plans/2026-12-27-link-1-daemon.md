# Link 1: the daemon and its console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The daemon knows which phone holds a link, sends a message to one phone, tells the end of a run of a task on the link, gives one link of pairing; the console shows it as a QR code; the answers of the daemon become the contract the Kotlin core decodes.

**Architecture:** Four small changes in `packages/daemon` and `packages/shared`, each behind the second ear that already exists. The QR code is drawn by one small library loaded when a code is shown. The contract fixtures are written by a test of the daemon and compared on every later run.

**Tech Stack:** Bun, TypeScript (strict, two spaces, double quotes, semicolons), React 19, `qrcode-generator` (MIT, no dependency), `jsqr` as a devDependency to read the code back.

**Spec:** `docs/superpowers/specs/2026-12-27-pocket-link-design.md` (parts 1, 5, 7.1, 7.5)

## Global Constraints

- Write code, comments and tests in English. The strings of the console are added in French and in English in `settingsStrings.ts`.
- No em dash (tiret cadratin) in any file. No emoji. Neutral borders, no gradient, no glass effect in the console.
- Nothing personal in a fixture, a commit or a capture: the specimens say "Veille du jardin", "Veille du matin", "Nouveautes du projet".
- No credential literal anywhere: the tests build their tokens at runtime and never print one.
- Test commands: `bun run test:daemon all <files without the tests/ prefix>` for the daemon (it refuses the prefix), `bun test --cwd packages/ui --timeout 20000 tests/<file>` for the console, `bun run typecheck` for the three workspaces.
- The second ear stays refused to a phone for every path under `/api/remote/`: nothing here opens a route to a phone.
- Commit prefix lowercase, short French summary: `feat(link): ...`, `test(link): ...`, `feat(ui): ...`.

## Worktree

```sh
cd /Users/anthonybailly/Projects/ThinnyTT
git worktree add -b feat/link-daemon /Users/anthonybailly/Projects/.sdd-work/wt-link-daemon main
cd /Users/anthonybailly/Projects/.sdd-work/wt-link-daemon
bun install --frozen-lockfile
```

Every path below is relative to that worktree.

---

### Task 1: The event of a recorded run

**Files:**
- Modify: `packages/shared/src/index.ts` (the `ServerEvent` union, about line 3207)
- Modify: `packages/daemon/src/orchestrator.ts:788-791` (the `onRun` callback of the `ScheduleRunner`)
- Test: `packages/daemon/tests/push-events.test.ts` (append one test inside the describe of the scheduled tasks)

**Interfaces:**
- Produces: `ServerEvent` gains `{ type: "schedule.run_recorded"; payload: ScheduleRun }`. Emitted for every run the scheduler writes (delivered, skipped, failed), after the run is in the base.

- [ ] **Step 1: Write the failing test**

Append inside the describe that covers the push of a scheduled task (the one holding `schedule_failed`, about line 362) a test that records every event of the orchestrator:

```ts
  test("a run of a task is told on the link the moment it is recorded", async () => {
    const agent = silentAgent();
    const mounted = await rig({ sender: () => undefined, adapters: { claude: agent.adapter } });
    const events: ServerEvent[] = [];
    mounted.orchestrator.onEvent((event) => events.push(event));
    const schedule = mounted.orchestrator.createSchedule({
      title: "Veille du matin",
      prompt: "Releve les nouveautes du projet",
      agentType: "claude",
      timing: { kind: "daily", time: "08:00" },
    });
    mounted.orchestrator.runScheduleNow(schedule.id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const told = events.filter((event) => event.type === "schedule.run_recorded");
    expect(told.length).toBe(1);
    const run = (told[0] as { payload: ScheduleRun }).payload;
    expect(run.scheduleId).toBe(schedule.id);
    expect(run.status).toBe("completed");
  });
```

Adapt the two calls to the names the orchestrator gives them: grep `createSchedule(` in `packages/daemon/src/orchestrator.ts`, and the method the route `POST /api/schedules/:id/run` calls in `packages/daemon/src/server.ts` (about line 2020). Import `ScheduleRun` and `ServerEvent` from `@thinnytt/shared`.

- [ ] **Step 2: Run it to make sure it fails**

Run: `bun run test:daemon all push-events.test.ts`
Expected: FAIL, `told.length` is 0.

- [ ] **Step 3: Write minimal implementation**

In `packages/shared/src/index.ts`, in the `ServerEvent` union, after the `schedule.deleted` member:

```ts
  /** A run of a scheduled task was just recorded: delivered, skipped, or failed to be delivered. */
  | { type: "schedule.run_recorded"; payload: ScheduleRun }
```

In `packages/daemon/src/orchestrator.ts`, the `onRun` callback given to the `ScheduleRunner` (about line 788):

```ts
      onRun: (schedule, run) => {
        this.hooks.scheduleEvent(schedule, run);
        this.routineLaunched(schedule, run);
        // Told on the link as it is recorded: a native application decides a notification on it.
        this.emit({ type: "schedule.run_recorded", payload: run });
      },
```

- [ ] **Step 4: Run the tests**

Run: `bun run test:daemon all push-events.test.ts schedule.test.ts` (drop `schedule.test.ts` if no file of that name exists: `ls packages/daemon/tests | grep schedule`).
Expected: PASS. Run `bun run typecheck`: PASS.

- [ ] **Step 5: Commit**

```sh
git add packages/shared/src/index.ts packages/daemon/src/orchestrator.ts packages/daemon/tests/push-events.test.ts
git commit -m "feat(link): un run de tache est dit sur la liaison des son enregistrement"
```

---

### Task 2: The device on the link, the message to one device, the link of pairing

**Files:**
- Modify: `packages/shared/src/index.ts` (`RemoteDevice`, `RemoteAccessPayload` about line 3611-3645; the `ServerEvent` union)
- Modify: `packages/daemon/src/remote-access.ts` (`RemoteAccessOptions`, `publicDevice`, the `/ws` branch of `handle` about line 637, `overview`, a new `notifyDevice`)
- Modify: `packages/daemon/src/server.ts` (`WsClientData` line 176, the upgrade at line 602, the creation of the ear at line 749, a route after line 2814, the options)
- Test: `packages/daemon/tests/link-daemon.test.ts` (new)
- Test to adjust: `packages/daemon/tests/remote-access.test.ts` (any deep equality on `devices` or on the overview)

**Interfaces:**
- Consumes: `DEVICE_TOKEN_PREFIX`, `RemoteAccess`, `createDaemonServer`.
- Produces:
  - `interface RemoteDeviceView extends RemoteDevice { connected: boolean }`
  - `interface NotifyPayload { title: string; body: string; at: string }`
  - `RemoteAccessPayload.devices: RemoteDeviceView[]`; `RemoteAccessPayload.pairingLink: string | null`
  - `ServerEvent` gains `{ type: "notify"; payload: NotifyPayload }`
  - `RemoteAccess.notifyDevice(id: string, payload: NotifyPayload): number`
  - `RemoteAccessOptions.addresses?: () => string[]` (default `localAddresses`), `RemoteAccessOptions.upstream.isConnected?: (id: string) => boolean`, `RemoteAccessOptions.upstream.notify?: (id: string, payload: NotifyPayload) => number`
  - `DaemonServerOptions.remoteAddresses?: () => string[]`
  - Route `POST /api/remote/devices/:id/notify` body `{ title, body }` answers `{ sent: number }`; 400 when the title is empty or over 80 characters, or the body over 200; 404 for an unknown or revoked device.

- [ ] **Step 1: Write the failing tests**

Create `packages/daemon/tests/link-daemon.test.ts`:

```ts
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
  const socket = new WebSocket(`ws://127.0.0.1:${phone.port}/ws`, { headers: { Authorization: `Bearer ${phone.token}` } });
  socket.addEventListener("open", () => sayOpened());
  socket.addEventListener("message", (event) => {
    const frame = JSON.parse(typeof event.data === "string" ? event.data : String(event.data)) as { type: string; payload?: NotifyPayload };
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
```

- [ ] **Step 2: Run to make sure they fail**

Run: `bun run test:daemon all link-daemon.test.ts`
Expected: FAIL (TypeScript errors on `remoteAddresses`, `pairingLink`, `connected`; the route answers 404).

- [ ] **Step 3: The shared types**

In `packages/shared/src/index.ts`, after `RemoteDevice`:

```ts
/** A phone as the list of the Mac shows it: its card, and whether it holds a link open. */
export interface RemoteDeviceView extends RemoteDevice {
  /** True while a WebSocket of that phone is open on the daemon. */
  connected: boolean;
}

/** A message the daemon sends to the sockets of one paired phone: the test of its notifications. */
export interface NotifyPayload {
  title: string;
  body: string;
  at: string;
}
```

In `RemoteAccessPayload`: replace `devices: RemoteDevice[]` by:

```ts
  devices: RemoteDeviceView[];
  /**
   * The link that pairs the application in one gesture: `thinnytt://pair?base=<base>&code=<code>`,
   * while a code waits and this machine has an address; null otherwise.
   */
  pairingLink: string | null;
```

In `ServerEvent`: `| { type: "notify"; payload: NotifyPayload }`.

- [ ] **Step 4: The second ear**

In `packages/daemon/src/remote-access.ts`: the type import gains `NotifyPayload` and `RemoteDeviceView`. `RemoteAccessOptions` becomes:

```ts
export interface RemoteAccessOptions {
  db: ThinnyDatabase;
  /** The first ear of the daemon: it answers in this process, from its own address on the loopback. */
  upstream: {
    port: number;
    token: string;
    answer: (request: Request) => Promise<Response> | Response;
    /** True while a socket of that device is open on the first ear. */
    isConnected?: (deviceId: string) => boolean;
    /** Sends a message to the sockets of that device; how many received it. */
    notify?: (deviceId: string, payload: NotifyPayload) => number;
  };
  port: number;
  /** Every interface by default. `127.0.0.1` keeps the second ear to this machine, as in the tests. */
  hostname?: string;
  /** The addresses a phone could type to reach this machine. The ones of the network by default. */
  addresses?: () => string[];
  now?: () => number;
}
```

`publicDevice` becomes:

```ts
/** A phone as the list shows it: never more than its name, when it last came, and whether it listens. */
export function publicDevice(device: RemoteDevice, connected = false): RemoteDeviceView {
  return {
    id: device.id,
    name: device.name,
    createdAt: device.createdAt,
    lastSeenAt: device.lastSeenAt,
    revokedAt: device.revokedAt,
    connected,
  };
}
```

In `overview()`, compute the addresses once (`const found = (this.options.addresses ?? localAddresses)();`) and use `found` where the two loops call `localAddresses()`; the return becomes:

```ts
    return {
      enabled: this.listening,
      secure: this.secure,
      port: this.port,
      problem: this.problem,
      addresses,
      pairing: this.pendingPairing(),
      pairingLink: this.pairingLink(addresses),
      devices: this.options.db.listRemoteDevices().map((device) =>
        publicDevice(device, this.options.upstream.isConnected?.(device.id) === true),
      ),
    };
```

Add two methods after `revokeDevice`:

```ts
  /** Sends a message to the sockets of one paired device. How many received it. */
  notifyDevice(id: string, payload: NotifyPayload): number {
    return this.options.upstream.notify?.(id, payload) ?? 0;
  }

  /**
   * The link that pairs the application in one gesture: the scheme of the application, the first
   * address of this machine without its page of pairing, and the code that waits.
   */
  private pairingLink(addresses: string[]): string | null {
    const pairing = this.pendingPairing();
    const first = addresses[0];
    if (!pairing || !first) return null;
    return `thinnytt://pair?base=${encodeURIComponent(first.replace(/\/pair$/, ""))}&code=${encodeURIComponent(pairing.code)}`;
  }
```

In `handle`, the `/ws` branch (about line 637) keeps its refusal of a phone without a token, and builds its upstream address so:

```ts
      // The id of the phone travels beside the token of the daemon, which the caller never sees:
      // the first ear then knows which device listens, and can speak to it alone.
      const upstreamToken = encodeURIComponent(this.options.upstream.token);
      const upstreamDevice = encodeURIComponent(device.id);
      const upstream = new WebSocket(`ws://127.0.0.1:${this.options.upstream.port}/ws?token=${upstreamToken}&device=${upstreamDevice}`);
```

- [ ] **Step 5: The first ear**

In `packages/daemon/src/server.ts`:

```ts
interface WsClientData {
  connectedAt: string;
  /** The paired phone behind this socket, when the second ear opened it; null for the Mac. */
  deviceId: string | null;
}

/** The id of a device as the database writes it: a UUID, read loosely. */
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** The bounds of a message sent to one phone. */
const NOTIFY_TITLE_MAX = 80;
const NOTIFY_BODY_MAX = 200;
```

After the `clients` set (line 498):

```ts
  /** True while a socket of that paired phone is open on this ear. */
  const deviceConnected = (deviceId: string): boolean =>
    Array.from(clients).some((ws) => ws.data.deviceId === deviceId);

  /** Sends a message to every socket of one paired phone. How many received it. */
  const sendToDevice = (deviceId: string, payload: NotifyPayload): number => {
    const frame = JSON.stringify({ type: "notify", payload } satisfies ServerEvent);
    let sent = 0;
    for (const ws of clients) {
      if (ws.data.deviceId !== deviceId || ws.readyState !== 1) continue;
      try {
        ws.send(frame);
        sent += 1;
      } catch {
        // A socket closing: the next one.
      }
    }
    return sent;
  };
```

The WebSocket upgrade (about line 602):

```ts
      if (pathname === "/ws") {
        if (!isAuthorized(req, url)) {
          return jsonResponse(req, { error: "Unauthorized" }, 401);
        }
        // The second ear names the phone it authenticated; anything else reads as the Mac.
        const rawDevice = url.searchParams.get("device") ?? "";
        const upgraded = srv.upgrade(req, {
          data: {
            connectedAt: new Date().toISOString(),
            deviceId: DEVICE_ID_PATTERN.test(rawDevice) ? rawDevice : null,
          },
        });
```

The creation of the ear (about line 749):

```ts
  const remote = new RemoteAccess({
    db: orchestrator.db,
    upstream: {
      port: boundPort,
      token,
      answer: (request) => server.fetch(request),
      isConnected: deviceConnected,
      notify: sendToDevice,
    },
    port: orchestrator.db.getSettings().remoteAccessPort,
    hostname: options.remoteHostname,
    ...(options.remoteAddresses ? { addresses: options.remoteAddresses } : {}),
  });
```

`DaemonServerOptions` gains, beside `remoteHostname`: `/** The addresses a phone could type to reach this machine; the ones of the network by default. */ remoteAddresses?: () => string[];`. Import `NotifyPayload` and `ServerEvent` from `@thinnytt/shared` if not already imported.

The route, right after the `DELETE /api/remote/devices/:id` block (about line 2814):

```ts
  // The test of the notifications of a native application: a message to the sockets of one paired
  // phone. From this Mac alone, like the rest of /api/remote.
  const remoteNotifyMatch = pathname.match(/^\/api\/remote\/devices\/([^/]+)\/notify$/);
  if (remoteNotifyMatch && method === "POST") {
    const body = await parseJsonBody(req);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const text = typeof body.body === "string" ? body.body.trim() : "";
    if (title.length === 0 || title.length > NOTIFY_TITLE_MAX || text.length > NOTIFY_BODY_MAX) {
      return jsonResponse(req, { error: "The message needs a title of 80 characters at most and a body of 200 at most" }, 400);
    }
    const device = orchestrator.db.findRemoteDeviceById(remoteNotifyMatch[1]!);
    if (!device || device.revokedAt) return jsonResponse(req, { error: "Unknown device" }, 404);
    return jsonResponse(req, { sent: remote.notifyDevice(device.id, { title, body: text, at: new Date().toISOString() }) });
  }
```

Adjust `packages/daemon/tests/remote-access.test.ts` where a deep equality on a device or on the overview now needs `connected: false` and `pairingLink: null`: read the failures, change only the expected values.

- [ ] **Step 6: Run the tests**

Run: `bun run test:daemon all link-daemon.test.ts remote-access.test.ts remote-access-tls.test.ts glance.test.ts push-events.test.ts`
Expected: PASS. Run `bun run typecheck`: PASS.

- [ ] **Step 7: Commit**

```sh
git add packages/shared/src/index.ts packages/daemon/src/remote-access.ts packages/daemon/src/server.ts packages/daemon/tests/link-daemon.test.ts packages/daemon/tests/remote-access.test.ts
git commit -m "feat(link): le demon sait quel telephone ecoute, lui parle et donne le lien d appairage"
```

---

### Task 3: The contract between the daemon and the Kotlin core

**Files:**
- Create: `packages/daemon/tests/support/pocketContract.ts` (the scenario, the normalizer, the typed specimens)
- Create: `packages/daemon/tests/pocket-contract.test.ts`
- Create: `android/core/src/test/resources/daemon/` with ten files, written by the test on its first run
- Modify: `packages/daemon/tests/support/quietServer.ts` (three additions: `remoteHostname`, `ear`, `daemonPort`)

**Interfaces:**
- Produces the fixtures every Kotlin decoder test reads (plan 2):

| File | The answer of |
|---|---|
| `glance.json` | `GET /api/glance` |
| `sessions.json` | `GET /api/sessions` |
| `session-detail.json` | `GET /api/sessions/:id` of the session that ran |
| `schedules.json` | `GET /api/schedules` |
| `schedule-runs.json` | `GET /api/schedules/:id/runs` |
| `projects.json` | `GET /api/projects` |
| `snapshot.json` | the `snapshot` frame of the link, kept to its keys `sessions`, `approvals`, `assistantMessages`, `projects`, `schedules` |
| `ws-events.json` | an array `{ type, payload }` of the frames the link sent during the scenario, then one typed frame for each event the scenario cannot produce |
| `assistant-reply.json` | a typed specimen of the answer of `POST /api/assistant/message` |
| `assistant-message.json` | a typed specimen of an `AssistantMessage` |

- [ ] **Step 1: The three additions to the quiet server**

In `packages/daemon/tests/support/quietServer.ts`: the options gain

```ts
    /** The interface the second ear listens on. `127.0.0.1` keeps it to this machine. */
    remoteHostname?: string;
```

the call to `createDaemonServer` gains `...(options.remoteHostname ? { remoteHostname: options.remoteHostname } : {})`, the interface `QuietServer` gains

```ts
  /** The second ear of this daemon, closed until a test starts it. */
  ear: RemoteAccess;
```

(import `RemoteAccess` from `../../src/remote-access`), and the returned object gains `ear: handle.remote,`.

- [ ] **Step 2: The scenario, the normalizer and the specimens**

Create `packages/daemon/tests/support/pocketContract.ts`:

```ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type AssistantMessage, type ScheduleRun, type ServerEvent } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnCallbacks, TurnHandle, TurnResult } from "../../src/adapters/types";
import { startQuietServer, type QuietServer } from "./quietServer";

/** The folder of the specimens: the Kotlin tests of the core read it. */
export const FIXTURES_DIR = join(import.meta.dir, "..", "..", "..", "..", "android", "core", "src", "test", "resources", "daemon");

export const FIXTURE_FILES = [
  "glance.json",
  "sessions.json",
  "session-detail.json",
  "schedules.json",
  "schedule-runs.json",
  "projects.json",
  "snapshot.json",
  "ws-events.json",
  "assistant-reply.json",
  "assistant-message.json",
] as const;

/**
 * An agent that follows the scenario of the contract: an answer, a reasoning, a tool call and its
 * result, then an approval it waits for, and a last line once it is decided.
 */
export class ScenarioAdapter implements AgentAdapter {
  public readonly agentType: AgentType = "claude";
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  public async detect(): Promise<AgentAvailability> {
    return { agentType: "claude", installed: true, binaryPath: "/mock/claude", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const callbacks: TurnCallbacks | undefined = opts.callbacks;
    callbacks?.onMessage?.({ role: "assistant", content: "Je releve les niveaux du jardin.", kind: "text" });
    callbacks?.onMessage?.({ role: "assistant", content: "Le capteur repond par le fichier du matin.", kind: "thinking" });
    callbacks?.onMessage?.({ role: "assistant", content: "", kind: "tool_call", toolName: "search", toolInput: "{\"pattern\":\"niveau\"}", toolStatus: "running", toolCallId: "call-1" });
    callbacks?.onMessage?.({ role: "tool", content: "niveau.txt: 12 cm", kind: "tool_result", toolName: "search", toolStatus: "success", toolCallId: "call-1" });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: (async () => {
        const decision = await callbacks?.onApprovalRequest?.({
          toolName: "Bash",
          description: "Lire le capteur du jardin",
          payload: { command: "cat niveau.txt" },
        });
        callbacks?.onMessage?.({ role: "assistant", content: decision === "allow" ? "Releve fait : 12 cm." : "Releve refuse.", kind: "text" });
        return { ok: true, nativeSessionId: "native-scenario", outputText: "Releve fait : 12 cm.", summary: "Releve fait : 12 cm." };
      })(),
    };
  }
}

/** A paired phone on the second ear of a daemon of test, after the scenario ran. */
export interface PocketRig {
  server: QuietServer;
  port: number;
  sessionId: string;
  scheduleId: string;
  frames: ServerEvent[];
  socket: WebSocket;
  call(method: string, path: string, body?: unknown): Promise<Response>;
  answer(method: string, path: string, body?: unknown): Promise<unknown>;
  close(): Promise<void>;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for a condition, 20 ms at a time; throws when it never comes. */
async function until(condition: () => boolean, what: string, limitMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > limitMs) throw new Error(`the scenario did not reach: ${what}`);
    await wait(20);
  }
}

/**
 * The scenario: one project, one session that runs, waits for an approval and is allowed, one task
 * run once by hand (its run asks an approval too, allowed the same way).
 */
export async function pocketScenario(): Promise<PocketRig> {
  const server = await startQuietServer({ adapters: { claude: new ScenarioAdapter() }, remoteHostname: "127.0.0.1" });
  const garden = server.project("Jardin");
  const port = await server.ear.start(0);
  const asked = (await (await server.call("POST", "/api/remote")).json()) as { remote: { pairing: { code: string } } };
  const paired = await fetch(`http://127.0.0.1:${port}/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: asked.remote.pairing.code, name: "Telephone de test" }),
  });
  if (paired.status !== 200) throw new Error(`the pairing of the scenario was refused: ${paired.status}`);
  const token = ((await paired.json()) as { deviceToken: string }).deviceToken;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const call = (method: string, path: string, body?: unknown): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const answer = async (method: string, path: string, body?: unknown): Promise<unknown> => (await call(method, path, body)).json();
  const frames: ServerEvent[] = [];
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: `Bearer ${token}` } });
  socket.addEventListener("message", (event) => {
    frames.push(JSON.parse(typeof event.data === "string" ? event.data : String(event.data)) as ServerEvent);
  });
  await until(() => frames.some((frame) => frame.type === "snapshot"), "the first snapshot of the link");
  const created = (await answer("POST", "/api/sessions", { projectId: garden.record.id, agentType: "claude", title: "Veille du jardin", prompt: "Releve les niveaux du jardin" })) as { session: { id: string } };
  const sessionId = created.session.id;
  const allowPending = async (): Promise<void> => {
    await until(() => server.db.listApprovals("pending").length > 0, "an approval that waits");
    for (const approval of server.db.listApprovals("pending")) {
      await call("POST", `/api/approvals/${approval.id}/resolve`, { decision: "allow" });
    }
  };
  await allowPending();
  const scheduled = (await answer(
    "POST",
    "/api/schedules",
    { title: "Veille du matin", prompt: "Releve les nouveautes du projet", agentType: "claude", projectId: garden.record.id, timing: { kind: "daily", time: "08:00" } },
  )) as { schedule: { id: string } };
  const scheduleId = scheduled.schedule.id;
  await answer("POST", `/api/schedules/${scheduleId}/run`);
  await allowPending();
  await wait(200);
  return {
    server,
    port,
    sessionId,
    scheduleId,
    frames,
    socket,
    call,
    answer,
    close: async () => {
      socket.close();
      await server.stop();
    },
  };
}

const ID_KEYS = /^(id|.*Id|.*Hash)$/;
const TIME_KEYS = /([Aa]t|Since|scheduledFor)$/;
const PATH_KEYS = /^(cwd|path|worktreePath)$/;
const NUMBER_KEYS = /^(lastTurnMs|durationMs)$/;

/** The same answer from one run to the next: ids, times, paths and durations read as fixed values. */
export function normalized(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((entry) => normalized(entry));
  if (value === null || typeof value !== "object") {
    if (typeof value === "string") {
      if (ID_KEYS.test(key)) return "<id>";
      if (TIME_KEYS.test(key)) return "2026-01-01T00:00:00.000Z";
      if (PATH_KEYS.test(key)) return "<path>";
    }
    if (typeof value === "number" && NUMBER_KEYS.test(key)) return 0;
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    out[name] = normalized(entry, name);
  }
  return out;
}

/** The typed specimens: no model answers in a test, so the shapes the assistant sends are written here, checked by TypeScript. */
export const ASSISTANT_MESSAGE_SPECIMEN: AssistantMessage = {
  id: "assistant-specimen-1",
  role: "assistant",
  source: "text",
  language: "fr",
  text: "Le jardin est a 12 cm ce matin.",
  speechText: "Le jardin est a douze centimetres ce matin.",
  actions: [{ tool: "list_sessions", ok: true, summary: "1 session lue" }],
  missionId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

/** The events the scenario cannot produce, typed by the daemon itself. */
export const TOLD_EVENTS: ServerEvent[] = [
  { type: "session.stream_delta", payload: { sessionId: "s-specimen", delta: "Rele", done: false } },
  { type: "session.stream_delta", payload: { sessionId: "s-specimen", delta: "", done: true } },
  { type: "session.stream_delta", payload: { sessionId: "s-specimen", delta: "Je cherche", done: false, kind: "thinking" } },
  { type: "assistant.message", payload: ASSISTANT_MESSAGE_SPECIMEN },
  { type: "assistant.reply_delta", payload: { delta: "Le jardin", language: "fr" } },
  {
    type: "assistant.speak",
    payload: { speakId: "speak-1", text: "Le jardin est a 12 cm ce matin.", speechText: "Le jardin est a douze centimetres ce matin.", language: "fr", messageId: "assistant-specimen-1" },
  },
  { type: "notify", payload: { title: "ThinnyTT", body: "Message d'essai", at: "2026-01-01T00:00:00.000Z" } },
];

/** The answer of `POST /api/assistant/message`, as the route builds it (server.ts, about line 2121). */
export const ASSISTANT_REPLY_SPECIMEN = {
  speakId: "speak-1",
  messageId: "assistant-specimen-1",
  replyText: "Le jardin est a 12 cm ce matin.",
  speechText: "Le jardin est a douze centimetres ce matin.",
  language: "fr",
  actions: [],
  missionId: null,
  message: ASSISTANT_MESSAGE_SPECIMEN,
};

export function readFixture(file: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, file), "utf8"));
}

export function writeFixture(file: string, value: unknown): void {
  mkdirSync(FIXTURES_DIR, { recursive: true });
  writeFileSync(join(FIXTURES_DIR, file), `${JSON.stringify(normalized(value), null, 2)}\n`);
}

export function fixtureExists(file: string): boolean {
  return existsSync(join(FIXTURES_DIR, file));
}
```

Read `AssistantMessage` (about line 1754 of `packages/shared/src/index.ts`), `ResolvedLanguage` and the answer of `/api/assistant/message` in `server.ts` (about line 2121), and make the two specimens match their fields exactly: TypeScript refuses a wrong word, which is the point.

- [ ] **Step 3: The test**

Create `packages/daemon/tests/pocket-contract.test.ts`:

```ts
// @daemon-test offline
import { describe, expect, test } from "bun:test";
import { isRemotePathAllowed } from "../src/remote-access";
import {
  ASSISTANT_MESSAGE_SPECIMEN,
  ASSISTANT_REPLY_SPECIMEN,
  FIXTURE_FILES,
  TOLD_EVENTS,
  fixtureExists,
  pocketScenario,
  readFixture,
  writeFixture,
} from "./support/pocketContract";

/** `write` rewrites the specimens after a change of the contract, read and accepted; anything else compares. */
const MODE = process.env.THINNY_POCKET_FIXTURES ?? "compare";

const SNAPSHOT_KEYS = ["sessions", "approvals", "assistantMessages", "projects", "schedules"];

function keepKeys(value: unknown, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!value || typeof value !== "object") return out;
  const source = value as Record<string, unknown>;
  for (const key of keys) out[key] = source[key] ?? null;
  return out;
}

describe("the contract between the daemon and the Kotlin core", () => {
  test("every answer of the routes the phone uses is written once and never drifts", async () => {
    const rig = await pocketScenario();
    try {
      const snapshot = rig.frames.find((frame) => frame.type === "snapshot");
      const captured: Record<string, unknown> = {
        "glance.json": await rig.answer("GET", "/api/glance"),
        "sessions.json": await rig.answer("GET", "/api/sessions"),
        "session-detail.json": await rig.answer("GET", `/api/sessions/${rig.sessionId}`),
        "schedules.json": await rig.answer("GET", "/api/schedules"),
        "schedule-runs.json": await rig.answer("GET", `/api/schedules/${rig.scheduleId}/runs`),
        "projects.json": await rig.answer("GET", "/api/projects"),
        "snapshot.json": keepKeys(snapshot?.payload, SNAPSHOT_KEYS),
        "ws-events.json": [...rig.frames.filter((frame) => frame.type !== "snapshot"), ...TOLD_EVENTS],
        "assistant-reply.json": ASSISTANT_REPLY_SPECIMEN,
        "assistant-message.json": ASSISTANT_MESSAGE_SPECIMEN,
      };
      for (const file of FIXTURE_FILES) {
        if (MODE === "write" || !fixtureExists(file)) {
          writeFixture(file, captured[file]);
          continue;
        }
        expect(readFixture(file)).toEqual(captured[file] === undefined ? undefined : normalized(captured[file]));
      }
      expect(FIXTURE_FILES.every((file) => fixtureExists(file))).toBe(true);
    } finally {
      await rig.close();
    }
  }, 30_000);

  test("the routes of the phone stay allowed by the second ear", () => {
    const routes = [
      ["GET", "/api/glance"],
      ["GET", "/api/sessions"],
      ["POST", "/api/sessions"],
      ["GET", "/api/sessions/s-1"],
      ["POST", "/api/sessions/s-1/messages"],
      ["POST", "/api/sessions/s-1/retry"],
      ["POST", "/api/sessions/s-1/cancel"],
      ["POST", "/api/sessions/s-1/reopen"],
      ["POST", "/api/sessions/s-1/archive"],
      ["DELETE", "/api/sessions/s-1"],
      ["POST", "/api/approvals/a-1/resolve"],
      ["GET", "/api/schedules"],
      ["PATCH", "/api/schedules/t-1"],
      ["POST", "/api/schedules/t-1/enabled"],
      ["POST", "/api/schedules/t-1/run"],
      ["GET", "/api/schedules/t-1/runs"],
      ["GET", "/api/projects"],
      ["POST", "/api/assistant/message"],
    ] as const;
    for (const [method, path] of routes) {
      expect(isRemotePathAllowed(method, path)).toBe(true);
    }
  });
});
```

- [ ] **Step 4: Write the specimens, then prove they hold**

Run: `THINNY_POCKET_FIXTURES=write bun run test:daemon all pocket-contract.test.ts`, then `bun run test:daemon all pocket-contract.test.ts` twice more.
Expected: PASS on the three runs. A difference on a compare run names a value that is not normalized yet: add its key to the right list in `normalized`, never a special case in the scenario.
Then read the ten files under `android/core/src/test/resources/daemon/` and check by eye: no path of this machine, no token, no personal word. The titles are "Veille du jardin" and "Veille du matin".

- [ ] **Step 5: Typecheck and commit**

Run: `bun run typecheck`. Expected: PASS.

```sh
git add packages/daemon/tests/support/pocketContract.ts packages/daemon/tests/support/quietServer.ts packages/daemon/tests/pocket-contract.test.ts android/core/src/test/resources/daemon
git commit -m "test(link): les reponses du demon au telephone deviennent le contrat du coeur kotlin"
```

---

### Task 4: The console shows the QR code, the link, the live device and the test message

**Files:**
- Modify: `packages/ui/package.json` (`qrcode-generator` in dependencies; `jsqr` in devDependencies), `bun.lock` at the root
- Create: `packages/ui/src/components/settings/QrCode.tsx`
- Modify: `packages/ui/src/api.ts` (one method on `api`, near `revokeRemoteDevice`, about line 1501)
- Modify: `packages/ui/src/components/settings/PhoneGroup.tsx`
- Modify: `packages/ui/src/settingsStrings.ts` (French and English)
- Test: `packages/ui/tests/qr-code.test.tsx` (new), `packages/ui/tests/phone-group.test.tsx` (append)

**Interfaces:**
- Consumes: `RemoteAccessPayload.pairingLink`, `RemoteDeviceView.connected`, `POST /api/remote/devices/:id/notify`.
- Produces: `api.notifyRemoteDevice(id: string, title: string, body: string): Promise<{ sent: number }>`; the component `QrCode` (`value: string`, `size?: number` default 168, `label?: string` default "QR code").

- [ ] **Step 1: Write the failing tests**

`packages/ui/tests/qr-code.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import jsQR from "jsqr";
import { renderToStaticMarkup } from "react-dom/server";
import { QrCode } from "../src/components/settings/QrCode";

/** Reads the black cells of the SVG back into a bitmap, as a camera would see it. */
function bitmapOf(markup: string, size: number): { data: Uint8ClampedArray; width: number; height: number } {
  const scale = 4;
  const width = size * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const cell of markup.matchAll(/<rect x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)" height="([0-9.]+)" fill="#000000"/g)) {
    const x0 = Math.round(Number(cell[1]) * scale);
    const y0 = Math.round(Number(cell[2]) * scale);
    const x1 = Math.round((Number(cell[1]) + Number(cell[3])) * scale);
    const y1 = Math.round((Number(cell[2]) + Number(cell[4])) * scale);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const at = (y * width + x) * 4;
        data[at] = 0;
        data[at + 1] = 0;
        data[at + 2] = 0;
      }
    }
  }
  return { data, width, height: width };
}

describe("the QR code of the link of pairing", () => {
  const links = [
    "thinnytt://pair?base=http%3A%2F%2F192.168.1.10%3A47322&code=123456",
    `thinnytt://pair?base=${encodeURIComponent("https://mac-name.tail1234.ts.net:47322")}&code=000000`,
    `thinnytt://pair?base=${encodeURIComponent(`https://${"long-name.".repeat(8)}example.net:47322`)}&code=999999`,
  ];
  for (const link of links) {
    test(`a camera reads back a link of ${link.length} characters`, () => {
      const bitmap = bitmapOf(renderToStaticMarkup(<QrCode value={link} />), 168);
      const decoded = jsQR(bitmap.data, bitmap.width, bitmap.height);
      expect(decoded?.data).toBe(link);
    });
  }

  test("the code says what it is to a reader of the page", () => {
    const markup = renderToStaticMarkup(<QrCode value="thinnytt://pair?base=x&code=123456" label="QR code" />);
    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-label="QR code"');
    expect(markup).toContain('shape-rendering="crispEdges"');
  });
});
```

If `jsqr` ships no types, add `packages/ui/src/jsqr.d.ts` with `declare module "jsqr" { export default function jsQR(data: Uint8ClampedArray, width: number, height: number): { data: string } | null; }`.

In `packages/ui/tests/phone-group.test.tsx`, read the top of the file first and build the state and the render the way its tests do (the providers and the language they give). Append:

```tsx
  test("a waiting code shows its QR code, its link and a way to copy it; a live device shows its button", async () => {
    const state: RemoteAccessPayload = {
      enabled: true,
      secure: false,
      port: 47322,
      problem: null,
      addresses: ["http://192.0.2.10:47322/pair"],
      pairing: { code: "123456", expiresAt: "2099-01-01T00:02:00.000Z" },
      pairingLink: "thinnytt://pair?base=http%3A%2F%2F192.0.2.10%3A47322&code=123456",
      devices: [
        { id: "d-1", name: "Telephone de test", createdAt: "2026-01-01T00:00:00.000Z", lastSeenAt: null, revokedAt: null, connected: true },
      ],
    };
    const markup = renderPhoneGroup({ state });
    expect(markup).toContain('aria-label="QR code"');
    expect(markup).toContain("thinnytt://pair?base=http%3A%2F%2F192.0.2.10%3A47322&amp;code=123456");
    expect(markup).toContain("Copier le lien");
    expect(markup).toContain("en direct");
    expect(markup).toContain("Envoyer un message d'essai");
  });

  test("a device with no link open shows neither the word nor the button", () => {
    const markup = renderPhoneGroup({ state: { ...sameStateWith({ connected: false }), pairing: null, pairingLink: null } });
    expect(markup).not.toContain("en direct");
    expect(markup).not.toContain("Envoyer un message d'essai");
    expect(markup).not.toContain('aria-label="QR code"');
  });
```

`renderPhoneGroup` and `sameStateWith` are the names to give the small helpers you write at the top of the describe from the pattern of the file (a state of base and a function that renders `<PhoneGroup state={...} />` inside the providers the file already uses).

- [ ] **Step 2: Run to make sure they fail**

Run: `bun test --cwd packages/ui --timeout 20000 tests/qr-code.test.tsx tests/phone-group.test.tsx`
Expected: FAIL (module not found; strings absent).

- [ ] **Step 3: The library and the component**

In the worktree: `bun add --cwd packages/ui qrcode-generator` and `bun add --cwd packages/ui -d jsqr`.

`qrcode-generator` 2.0.4 ships its own types (`dist/qrcode.d.ts`, listed in its `exports`), so `@types/qrcode-generator` is not installed. If `tsc` rejects the default import below, keep the named one (`import { qrcode } from "qrcode-generator";`) and say so in the report.

`packages/ui/src/components/settings/QrCode.tsx`:

```tsx
import React, { useMemo } from "react";
import qrcode from "qrcode-generator";

/**
 * A QR code drawn as an SVG of squares: one rect per black cell, on a white ground with its quiet
 * zone. Loaded only when a code is shown (see PhoneGroup), so the page pays for it when it needs it.
 */
export const QrCode: React.FC<{ value: string; size?: number; label?: string }> = ({ value, size = 168, label = "QR code" }) => {
  const cells = useMemo((): boolean[][] => {
    const code = qrcode(0, "M");
    code.addData(value, "Byte");
    code.make();
    const count = code.getModuleCount();
    const rows: boolean[][] = [];
    for (let row = 0; row < count; row += 1) {
      const line: boolean[] = [];
      for (let column = 0; column < count; column += 1) line.push(code.isDark(row, column));
      rows.push(line);
    }
    return rows;
  }, [value]);
  const count = cells.length;
  // Four cells of quiet zone on every side, as the standard asks of a reader.
  const unit = size / (count + 8);
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      style={{ display: "block", background: "#ffffff", borderRadius: 4 }}
    >
      {cells.flatMap((line, row) =>
        line.map((dark, column) =>
          dark ? (
            <rect key={`${row}-${column}`} x={(column + 4) * unit} y={(row + 4) * unit} width={unit} height={unit} fill="#000000" />
          ) : null,
        ),
      )}
    </svg>
  );
};
```

- [ ] **Step 4: The client and the strings**

In `packages/ui/src/api.ts`, after `revokeRemoteDevice`:

```ts
  /** Sends a message to the sockets of one paired phone: the test of its notifications. */
  notifyRemoteDevice: async (id: string, title: string, body: string): Promise<{ sent: number }> => {
    const response = await request(`/api/remote/devices/${encodeURIComponent(id)}/notify`, {
      method: "POST",
      body: JSON.stringify({ title, body }),
    });
    return (await response.json()) as { sent: number };
  },
```

Use the request helper the file really uses for a POST with a body: read `testPushSubscription` (about line 1521) and copy its shape.

In `settingsStrings.ts`, French block, after `phoneRevoked`:

```ts
    phoneQrLabel: "QR code",
    phoneQrDesc: "À scanner avec l'application ThinnyTT Poche sur Android, ou à ouvrir depuis le lien.",
    phoneLinkCopy: "Copier le lien",
    phoneLinkCopied: "Lien copié.",
    phoneLinkNotCopied: "Le lien n'a pas pu être copié.",
    phoneDeviceLive: "en direct",
    phoneNotifyButton: "Envoyer un message d'essai",
    phoneNotifySent: "Message envoyé à {name}.",
    phoneNotifyNone: "{name} n'a pas la liaison ouverte.",
    phoneNotifyRefused: "Le démon a refusé le message.",
```

English block, after `phoneRevoked`:

```ts
    phoneQrLabel: "QR code",
    phoneQrDesc: "Scan it with the ThinnyTT Pocket app on Android, or open the link.",
    phoneLinkCopy: "Copy the link",
    phoneLinkCopied: "Link copied.",
    phoneLinkNotCopied: "The link could not be copied.",
    phoneDeviceLive: "live",
    phoneNotifyButton: "Send a test message",
    phoneNotifySent: "Message sent to {name}.",
    phoneNotifyNone: "{name} has no link open.",
    phoneNotifyRefused: "The daemon refused the message.",
```

If `SettingsStringKey` is derived from the keys of one block, the other block must hold the same keys: a test of the file fails when they differ.

- [ ] **Step 5: The group of the phone**

In `PhoneGroup.tsx`:

- The type import gains `RemoteDeviceView` (and loses `RemoteDevice` where unused). Import `copyText` from `../../api` (exported there, about line 242). Load the code when needed: `const QrCode = React.lazy(() => import("./QrCode"));`.
- State beside `subNote`: `const [linkNote, setLinkNote] = useState<string | null>(null);` and `const [busyDevice, setBusyDevice] = useState<string | null>(null);`.
- After the block that shows the digits of `state.pairing`:

```tsx
          {state.pairing && state.pairingLink && (
            <>
              <SettingRow label={s("phoneQrLabel")} description={s("phoneQrDesc")}>
                <React.Suspense fallback={null}>
                  <QrCode value={state.pairingLink} label={s("phoneQrLabel")} />
                </React.Suspense>
              </SettingRow>
              <SettingRow label={s("phoneLinkCopy")} description={state.pairingLink}>
                <button type="button" className="btn btn-sm" onClick={() => void copyLink(state.pairingLink ?? "")}>
                  {s("phoneLinkCopy")}
                </button>
              </SettingRow>
              {linkNote && <SettingNote live>{linkNote}</SettingNote>}
            </>
          )}
```

- Beside `revoke`:

```tsx
  const copyLink = async (link: string) => {
    setLinkNote((await copyText(link)) ? s("phoneLinkCopied") : s("phoneLinkNotCopied"));
  };

  const notify = async (device: RemoteDeviceView) => {
    setBusyDevice(device.id);
    try {
      const answer = await api.notifyRemoteDevice(device.id, "ThinnyTT", s("phoneNotifyButton"));
      setSubNote(answer.sent > 0 ? s("phoneNotifySent", { name: device.name }) : s("phoneNotifyNone", { name: device.name }));
    } catch {
      setSubNote(s("phoneNotifyRefused"));
    } finally {
      setBusyDevice(null);
    }
  };
```

- In the list of linked devices, the description of a row says when the device is live:

```tsx
                <SettingItem
                  key={device.id}
                  label={device.name}
                  description={
                    <>
                      {whenText(device, s, lang)}
                      {device.connected ? `, ${s("phoneDeviceLive")}` : ""}
                    </>
                  }
                >
                  <button type="button" className="btn btn-sm" disabled={busyDevice === device.id} onClick={() => void notify(device)}>
                    {s("phoneNotifyButton")}
                  </button>
```

followed by the button that revokes, unchanged. Buttons stay visible at rest (a rule of the owner): none is hidden until a hover. If `subNote` is shown only inside the block of the push subscriptions, add `<SettingNote live>{subNote}</SettingNote>` right under the list of linked devices when `subNote` is set and `pushOn` is false, so the answer of the test message is read.

- [ ] **Step 6: Run the tests**

Run: `bun test --cwd packages/ui --timeout 20000 tests/qr-code.test.tsx tests/phone-group.test.tsx tests/phone-app.test.tsx`, then the whole suite of the console: `bun test --cwd packages/ui --timeout 20000 tests`.
Expected: PASS. Run `bun run typecheck` and `bun run build:ui`: PASS.

- [ ] **Step 7: Commit**

```sh
git add bun.lock packages/ui/package.json packages/ui/src/components/settings/QrCode.tsx packages/ui/src/api.ts packages/ui/src/components/settings/PhoneGroup.tsx packages/ui/src/settingsStrings.ts packages/ui/tests/qr-code.test.tsx packages/ui/tests/phone-group.test.tsx
git commit -m "feat(ui): le code de liaison se scanne, le lien se copie, un telephone en direct recoit un message d essai"
```

---

### Task 5: The whole check and the pull request

It runs once task 6 is committed too.

- [ ] **Step 1: Every suite**

Run: `bun run typecheck`, then `bun run test:daemon all` in four parts (list the files with `ls packages/daemon/tests/*.test.ts | sed 's|packages/daemon/tests/||'`, cut the list in four), then `bun test --cwd packages/shared --timeout 20000 tests` and `bun test --cwd packages/ui --timeout 20000 tests`.
Expected: every suite green. A test that fails because of `connected` or `pairingLink` is adjusted in its expected values, never in the code of the daemon.

- [ ] **Step 2: Push and merge**

```sh
git push -u origin feat/link-daemon
gh pr create --base main --head feat/link-daemon --title "feat(link): le demon connait ses telephones et le contrat du coeur kotlin" --body "$(cat <<'EOF'
## Ce que fait cette demande

- Un run de tache planifiee est dit sur la liaison des son enregistrement (`schedule.run_recorded`).
- Le demon sait quel telephone tient une liaison ouverte (`connected`), envoie un message aux sockets d'un seul appareil (`POST /api/remote/devices/:id/notify`), et donne le lien d'appairage (`pairingLink`).
- La console montre un QR code et un lien a copier, un telephone en direct, un message d'essai.
- Les reponses du demon au telephone deviennent des specimens sous `android/core/src/test/resources/daemon/`, compares a chaque run.

## Controles

- typecheck des trois paquets
- suite du daemon, suite de shared, suite de ui
- QR code relu par jsqr

Spec: docs/superpowers/specs/2026-12-27-pocket-link-design.md
EOF
)"
```

Read `gh run list --branch feat/link-daemon` until the run is green (`gh run view <id> --log-failed` otherwise). Then `gh pr merge --merge --delete-branch`. Leave local `main` of the primary checkout alone if another session sits there; say in the report that `origin/main` moved.

---

### Task 6: A route the telephone can call to turn a task on and off

Added on 2026-12-27, before the pull request, and done before the whole check of task 5.
`HttpURLConnection`, the HTTP client of the JDK and of Android, sends no `PATCH`: the telephone
cannot call `PATCH /api/schedules/:id`. The daemon gets a second way in for that one change. The
console keeps its own route. The telephone already calls this one (`DaemonClient.setScheduleEnabled`,
plan 2, task 3).

- [ ] **Step 1: Write the tests**

In `packages/daemon/tests/link-daemon.test.ts`, a second `describe("the on and off of a task from a phone")` on the rig of the file (`build()`, `linkedPhone(server, name)`, the token of a phone in the header `Authorization` on the port of the second ear). Create the task on the first ear: `POST /api/schedules` with the token of the owner and `{ title: "Veille du matin", prompt: "Lis le journal du jardin.", agentType: "claude", timing: { kind: "every", everyMinutes: 60 } }` (a timing is a flat record with a `kind`, the form `@thinnytt/shared` declares), status 201, keep `schedule.id`. Then on the second ear:

- `POST /api/schedules/<id>/enabled` with `{ "enabled": false }` answers 200 and `{ schedule }` whose `enabled` is `false`; `GET /api/schedules` on the first ear shows the task off;
- with `{ "enabled": true }` it answers 200 and the task is on again;
- a body that carries no boolean (`{}`, `{ "enabled": "false" }`, a body that is not JSON) answers 400 and changes nothing;
- an unknown id answers 404;
- a request without the token of a phone answers 401.

In `packages/daemon/tests/pocket-contract.test.ts`, add `["POST", "/api/schedules/t-1/enabled"],` under the line of the `PATCH` (step 3 of task 3).

Run: `bun run test:daemon all link-daemon.test.ts`. Expected: the new tests FAIL (404 from the daemon, which knows no such route).

- [ ] **Step 2: The route**

In `packages/daemon/src/server.ts`, right after the block of `scheduleMatch` (the one that serves `PATCH`), a block for `method === "POST"` and `/^\/api\/schedules\/([^/]+)\/enabled$/`: read the body with `parseJsonBody`; answer 400 `{ error: "\"enabled\" must be a boolean" }` when the body is not an object or when `enabled` is not a boolean; call `orchestrator.schedules.update(id, { enabled })`; answer 404 `{ error: "Schedule not found" }` when it returns null, else 200 `{ schedule }`. The second ear lets the route through by itself: `isRemotePathAllowed` holds refusals, and this route is not one of them.

Run: `bun run test:daemon all link-daemon.test.ts pocket-contract.test.ts`. Expected: PASS.
Run: `bun run typecheck`. Expected: PASS.

- [ ] **Step 3: Commit**

```sh
git add packages/daemon/src/server.ts packages/daemon/tests/link-daemon.test.ts packages/daemon/tests/pocket-contract.test.ts
git commit -m "feat(daemon): une route de mise en marche et d arret qu un telephone sait parler"
```
