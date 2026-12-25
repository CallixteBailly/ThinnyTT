import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_CAPABILITIES,
  type AgentAvailability,
  type AgentCapabilities,
  type AgentType,
  type RemoteAccessPayload,
} from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { certificateHosts } from "../src/remote-access";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

/**
 * The second ear under TLS. The certificate is made here by openssl, for the test alone: it is
 * self-signed, so every client of the tests (fetch, WebSocket) is told not to check it. When
 * openssl is not on the machine, the tests that need a certificate are skipped, with the reason
 * printed once.
 */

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

interface TlsFiles {
  /** The folder that holds the files, removed when the tests are done. */
  dir: string;
  /** The certificate, with `DNS:mac.example.test` in its subject alternative names. */
  cert: string;
  /** The private key that goes with it. */
  key: string;
  /** A key of the same kind, made apart: the server must refuse it. */
  wrongKey: string;
}

/** The certificate and the two keys of the tests, in a folder made for them. */
function makeCertificates(): TlsFiles | null {
  const dir = mkdtempSync(join(tmpdir(), "thinny-tls-"));
  const cert = join(dir, "cert.pem");
  const key = join(dir, "key.pem");
  const wrongKey = join(dir, "wrongkey.pem");
  try {
    // An RSA key: the server of the daemon (BoringSSL, through Bun) refuses an EC key written by
    // LibreSSL, the openssl of macOS, and this test must pass with whichever openssl it finds.
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "2",
        "-subj",
        "/CN=thinny-test",
        "-addext",
        "subjectAltName=DNS:mac.example.test,IP:127.0.0.1",
      ],
      { stdio: "ignore" },
    );
    execFileSync("openssl", ["genrsa", "-out", wrongKey, "2048"], { stdio: "ignore" });
    return { dir, cert, key, wrongKey };
  } catch {
    console.warn("[tls] openssl is missing on this machine: the tests of the certificate are skipped");
    return null;
  }
}

const TLS = makeCertificates();

afterAll(() => {
  if (TLS) rmSync(TLS.dir, { recursive: true, force: true });
});

/** The fetch of these tests: the certificate is self-signed and made for them. */
const insecure = { tls: { rejectUnauthorized: false } } as RequestInit;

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
    adapters: { claude: new QuietAdapter("claude") },
  });
  await orchestrator.init();
  uiDir = mkdtempSync(join(tmpdir(), "thinny-tls-ui-"));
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

function owner(server: Built): Record<string, string> {
  return { Authorization: `Bearer ${server.handle.token}` };
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const port = probe.port ?? 0;
  probe.stop(true);
  return port;
}

/** The four settings of the ear, with the files of the test certificate. */
function tlsSettings(port: number, cert: string, key: string) {
  return { remoteAccessEnabled: true, remoteAccessPort: port, remoteAccessTlsCert: cert, remoteAccessTlsKey: key };
}

/** Asks the Mac for a code, as the settings of the console do. */
async function askCode(server: Built): Promise<string> {
  const body = await json<{ remote: RemoteAccessPayload }>(
    await fetch(`${loopback(server)}/api/remote`, { method: "POST", headers: owner(server) }),
  );
  expect(body.remote.pairing?.code).toMatch(/^[0-9]{6}$/);
  return body.remote.pairing?.code ?? "";
}

/** What a socket of a phone receives first, or null when it never opens. */
function firstSocketMessage(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    // The certificate is self-signed and made for this test: the client is told not to check it.
    const socket = new WebSocket(url, { tls: { rejectUnauthorized: false } } as never);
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

describe("The second ear under TLS", () => {
  test.skipIf(!TLS)(
    "serves the certificate: healthz over https, and the names of the certificate first",
    async () => {
      if (!TLS) throw new Error("unreachable");
      const server = await build();
      const ear = server.handle.remote;
      const port = await freePort();
      expect(await ear.sync(tlsSettings(port, TLS.cert, TLS.key))).toBe(true);

      const health = await fetch(`https://127.0.0.1:${port}/healthz`, insecure);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true });

      const shown = ear.overview();
      expect(shown.enabled).toBe(true);
      expect(shown.secure).toBe(true);
      expect(shown.problem).toBeNull();
      expect(shown.addresses[0]).toBe(`https://mac.example.test:${port}/pair`);
      for (const address of shown.addresses) expect(address.startsWith("https://")).toBe(true);
    },
  );

  test.skipIf(!TLS)(
    "carries the socket of a paired phone: it links over https and receives what the first ear sends",
    async () => {
      if (!TLS) throw new Error("unreachable");
      const server = await build();
      const port = await freePort();
      await server.handle.remote.sync(tlsSettings(port, TLS.cert, TLS.key));
      const code = await askCode(server);
      const linked = await fetch(`https://127.0.0.1:${port}/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, name: "iPhone" }),
        ...insecure,
      });
      expect(linked.status).toBe(200);
      const { deviceToken } = await json<{ deviceToken: string }>(linked);

      const first = await firstSocketMessage(`wss://127.0.0.1:${port}/ws?token=${encodeURIComponent(deviceToken)}`);
      expect(first).not.toBeNull();
      expect(JSON.parse(first ?? "{}").type).toBe("snapshot");
    },
  );

  test.skipIf(!TLS)("either file empty: plain HTTP as before", async () => {
    if (!TLS) throw new Error("unreachable");
    const server = await build();
    const ear = server.handle.remote;
    const port = await freePort();
    expect(await ear.sync(tlsSettings(port, TLS.cert, ""))).toBe(true);
    const shown = ear.overview();
    expect(shown.secure).toBe(false);
    expect(shown.problem).toBeNull();
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
    for (const address of shown.addresses) expect(address.startsWith("http://")).toBe(true);

    // The other file alone names nothing either.
    const second = await freePort();
    expect(await ear.sync(tlsSettings(second, "", TLS.key))).toBe(true);
    expect(ear.overview().secure).toBe(false);
    expect((await fetch(`http://127.0.0.1:${second}/healthz`)).status).toBe(200);
  });

  test.skipIf(!TLS)(
    "a file that cannot be read closes the ear, keeps the reason, and clears it once the ear starts",
    async () => {
      if (!TLS) throw new Error("unreachable");
      const server = await build();
      const ear = server.handle.remote;
      const port = await freePort();
      const said: string[] = [];
      const original = console.error;
      console.error = (message: string) => said.push(message);
      const missingKey = join(TLS.dir, "missing-key.pem");
      let changed = true;
      try {
        changed = await ear.sync(tlsSettings(port, TLS.cert, missingKey));
      } finally {
        console.error = original;
      }
      expect(changed).toBe(false);
      expect(ear.listening).toBe(false);
      const shown = ear.overview();
      expect(shown.problem).toBe("tls_unreadable");
      expect(shown.secure).toBe(false);
      expect(shown.addresses).toEqual([]);
      // The ear never fell back to plain HTTP.
      await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow();
      // The error is said, and no path of key material travels with it.
      expect(said.some((line) => line.includes("[remote]"))).toBe(true);
      for (const line of said) {
        expect(line).not.toContain(missingKey);
        expect(line).not.toContain(TLS.key);
        expect(line).not.toContain(TLS.cert);
      }

      // The reason stays while the ear is closed, and is cleared the moment it starts.
      expect(await ear.sync(tlsSettings(port, TLS.cert, TLS.key))).toBe(true);
      expect(ear.overview().problem).toBeNull();
      expect(ear.overview().secure).toBe(true);
      // Both files go away: the ear restarts in plain HTTP, still without a reason.
      expect(await ear.sync(tlsSettings(port, "", ""))).toBe(true);
      expect(ear.overview().problem).toBeNull();
      expect(ear.overview().secure).toBe(false);
    },
  );

  test.skipIf(!TLS)(
    "a key that is not the one of the certificate, or a file that is not a certificate: the server refuses, the ear stays closed",
    async () => {
      if (!TLS) throw new Error("unreachable");
      const server = await build();
      const ear = server.handle.remote;
      const port = await freePort();
      const said: string[] = [];
      const original = console.error;
      console.error = (message: string) => said.push(message);
      let changed = true;
      try {
        changed = await ear.sync(tlsSettings(port, TLS.cert, TLS.wrongKey));
      } finally {
        console.error = original;
      }
      expect(changed).toBe(false);
      expect(ear.listening).toBe(false);
      expect(ear.overview().problem).toBe("tls_rejected");
      expect(ear.overview().addresses).toEqual([]);

      // A file that is not a certificate is refused the same way.
      const fake = join(TLS.dir, "not-a-cert.pem");
      writeFileSync(fake, "this is not a certificate\n");
      const again = await ear.sync(tlsSettings(port, fake, TLS.key));
      expect(again).toBe(false);
      expect(ear.overview().problem).toBe("tls_rejected");
      expect(said.some((line) => line.includes("[remote]"))).toBe(true);
    },
  );

  test("a port another program holds is said, and the first ear keeps serving", async () => {
    const server = await build();
    const ear = server.handle.remote;
    const taken = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("occupied") });
    const port = taken.port ?? 0;
    const said: string[] = [];
    const original = console.error;
    console.error = (message: string) => said.push(message);
    let changed = true;
    try {
      changed = await ear.sync(tlsSettings(port, "", ""));
    } finally {
      console.error = original;
      taken.stop(true);
    }
    expect(changed).toBe(false);
    expect(ear.listening).toBe(false);
    expect(ear.overview().problem).toBe("port_taken");
    // The first ear never noticed.
    expect((await fetch(`${loopback(server)}/api/state`, { headers: owner(server) })).status).toBe(200);
  });

  test("switched off on purpose, the ear drops the reason a failure left", async () => {
    const server = await build();
    const ear = server.handle.remote;
    const taken = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("occupied") });
    const port = taken.port ?? 0;
    const said: string[] = [];
    const original = console.error;
    console.error = (message: string) => said.push(message);
    let changed = true;
    try {
      changed = await ear.sync(tlsSettings(port, "", ""));
    } finally {
      console.error = original;
      taken.stop(true);
    }
    expect(changed).toBe(false);
    expect(ear.overview().problem).toBe("port_taken");

    // The owner turns the ear off: no reason is kept, he closed it himself. Nothing else
    // changed: the ear was already closed, so the switch alone answers nothing to redo.
    expect(
      await ear.sync({
        remoteAccessEnabled: false,
        remoteAccessPort: port,
        remoteAccessTlsCert: "",
        remoteAccessTlsKey: "",
      }),
    ).toBe(false);
    expect(ear.listening).toBe(false);
    expect(ear.overview().problem).toBeNull();
    expect(said.some((line) => line.includes("[remote]"))).toBe(true);
  });

  test.skipIf(!TLS)(
    "the ear restarts when one of its four settings changes while it listens",
    async () => {
      if (!TLS) throw new Error("unreachable");
      const server = await build();
      const ear = server.handle.remote;
      const first = await freePort();
      const plain = tlsSettings(first, "", "");
      expect(await ear.sync(plain)).toBe(true);
      expect(ear.overview().secure).toBe(false);

      // The same settings again: nothing changes.
      expect(await ear.sync(plain)).toBe(false);
      expect(ear.listening).toBe(true);

      // The two files arrive: the ear turns to HTTPS on the same port.
      expect(await ear.sync(tlsSettings(first, TLS.cert, TLS.key))).toBe(true);
      expect(ear.overview().secure).toBe(true);
      expect(ear.overview().port).toBe(first);
      // And again with the same files: nothing changes.
      expect(await ear.sync(tlsSettings(first, TLS.cert, TLS.key))).toBe(false);

      // The files go away: back to plain HTTP.
      expect(await ear.sync(plain)).toBe(true);
      expect(ear.overview().secure).toBe(false);
      expect(ear.overview().port).toBe(first);

      // Another port: the ear moves.
      const second = await freePort();
      expect(await ear.sync(tlsSettings(second, "", ""))).toBe(true);
      expect(ear.overview().port).toBe(second);
    },
  );
});

describe("The names taken from a certificate", () => {
  /** A certificate whose subject alternative names are the given line, in a folder made for it. */
  function certificateWith(san: string): { cert: string; dir: string } | null {
    const dir = mkdtempSync(join(tmpdir(), "thinny-san-"));
    const cert = join(dir, "cert.pem");
    try {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "ec",
          "-pkeyopt",
          "ec_paramgen_curve:prime256v1",
          "-nodes",
          "-keyout",
          join(dir, "key.pem"),
          "-out",
          cert,
          "-days",
          "2",
          "-subj",
          "/CN=thinny-test",
          "-addext",
          `subjectAltName=${san}`,
        ],
        { stdio: "ignore" },
      );
      return { cert, dir };
    } catch {
      rmSync(dir, { recursive: true, force: true });
      return null;
    }
  }

  test.skipIf(!TLS)(
    "keep the names a phone could type, and skip an IP literal, a wildcard, a port, a path, a space, a name too long or not ASCII",
    async () => {
      if (!TLS) throw new Error("unreachable");
      const made = certificateWith(
        [
          "DNS:mac.example.test",
          "DNS:bad name",
          "DNS:*.wild.example.test",
          "DNS:host.example.test:8443",
          "DNS:host.example.test/path",
          "DNS:127.0.0.1",
          "DNS:::1",
          "DNS:münchen.example.test",
          `DNS:${"a".repeat(254)}.example.test`,
          "DNS:good.example.test",
          "DNS:0.0.0.0",
        ].join(","),
      );
      if (!made) throw new Error("openssl refused the certificate of the shapes");
      try {
        const hosts = certificateHosts(await Bun.file(made.cert).text());
        // The two addresses written as literals (IPv4 and IPv6) are skipped like the rest, and
        // the good names keep their order.
        expect(hosts).toEqual(["mac.example.test", "good.example.test"]);
      } finally {
        rmSync(made.dir, { recursive: true, force: true });
      }
    },
  );
});
