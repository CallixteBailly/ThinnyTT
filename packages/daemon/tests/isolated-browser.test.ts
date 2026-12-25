// @daemon-test macos
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  BrowserLaunchContext,
  BrowserLauncher,
  BrowserProcessHandle,
  BrowserProtocolMessage,
  IsolatedBrowserEvent,
  IsolatedBrowserOptions,
} from "../src/isolated-browser";
import {
  CHROME_CANDIDATES,
  IsolatedBrowserService,
  chromeRunnerArgs,
  isPublicHttpUrl,
  resolveDockerImageName,
  validateBrowserUrl,
} from "../src/isolated-browser";

const REAL_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

let dir = "";

afterEach(() => {
  if (dir) {
    rmSync(dir, { recursive: true, force: true });
    dir = "";
  }
});

const SESSION_ID = "sess-test";

const OPEN_HOST = "example-open.test";
const PRIVATE_HOST = "private-target.test";
const ALLOWED_HOST = "allowed-target.test";

const PAGE_URL = `https://${OPEN_HOST}/`;
const PAGE_TITLE = "Example title";
const PAGE_TEXT = "Hello isolated page content";

type CommandResponder = (command: BrowserProtocolMessage) => Record<string, unknown> | null | undefined;
type CommandEmitter = (command: BrowserProtocolMessage, handle: FakeBrowserHandle) => void;

/** A fake duplex transport: records each command, answers it, and can deliver events. */
class FakeBrowserHandle implements BrowserProcessHandle {
  public readonly sent: BrowserProtocolMessage[] = [];
  public killed = false;
  public responder?: CommandResponder;
  public emitter?: CommandEmitter;
  private readonly listeners = new Set<(message: BrowserProtocolMessage) => void>();
  private readonly exitListeners = new Set<(info: { code: number | null; signal: string | null }) => void>();

  constructor(public readonly profileDir: string | null) {}

  public send(message: BrowserProtocolMessage): void {
    this.sent.push(message);
    if (typeof message.id === "number") {
      const custom = this.responder?.(message);
      this.reply(message.id, custom ?? this.defaultResult(message));
    }
    this.emitter?.(message, this);
  }

  public onMessage(listener: (message: BrowserProtocolMessage) => void): void {
    this.listeners.add(listener);
  }

  public onExit(listener: (info: { code: number | null; signal: string | null }) => void): void {
    this.exitListeners.add(listener);
  }

  public async kill(): Promise<void> {
    this.killed = true;
    for (const listener of [...this.exitListeners]) {
      listener({ code: null, signal: null });
    }
  }

  public deliver(message: BrowserProtocolMessage): void {
    for (const listener of [...this.listeners]) {
      listener(message);
    }
  }

  public reply(id: number, result: Record<string, unknown>): void {
    this.deliver({ id, result });
  }

  public commands(method: string): BrowserProtocolMessage[] {
    return this.sent.filter((message) => message.method === method);
  }

  private defaultResult(command: BrowserProtocolMessage): Record<string, unknown> {
    if (command.method === "Target.attachToTarget") {
      return { sessionId: SESSION_ID };
    }
    if (command.method === "Page.navigate") {
      return { frameId: "frame-1", loaderId: "loader-1" };
    }
    if (command.method === "Runtime.evaluate") {
      const expression = String((command.params as { expression?: unknown } | undefined)?.expression ?? "");
      if (expression.includes("document.body ? document.body.innerText")) {
        return { result: { value: { url: PAGE_URL, title: PAGE_TITLE, text: PAGE_TEXT } } };
      }
      if (expression.includes("window.location ? window.location.href")) {
        return { result: { value: { url: PAGE_URL, title: PAGE_TITLE } } };
      }
      if (expression.includes("querySelector")) {
        if (expression.includes("#does-not-exist")) {
          return { result: { value: { ok: false, message: "Element not found" } } };
        }
        return { result: { value: { ok: true, x: 40, y: 30, tag: "button" } } };
      }
    }
    return {};
  }
}

/** A fake launcher: hands out fake handles and records what the service asked for. */
class FakeLauncher implements BrowserLauncher {
  public readonly handles: FakeBrowserHandle[] = [];
  public lastContext: BrowserLaunchContext | null = null;

  constructor(public readonly binaryPath?: string | null) {}

  public start(context: BrowserLaunchContext): BrowserProcessHandle {
    this.lastContext = context;
    const profileDir = context.profileDir ?? `/tmp/fake-browser-profile-${this.handles.length}`;
    const handle = new FakeBrowserHandle(context.profileDir === null ? null : profileDir);
    handle.emitter = standardEmitter;
    this.handles.push(handle);
    return handle;
  }
}

function standardEmitter(command: BrowserProtocolMessage, handle: FakeBrowserHandle): void {
  // Asked once, at the level of the browser, it reports its only page.
  if (command.method === "Target.setAutoAttach" && !command.sessionId) {
    handle.deliver({
      method: "Target.attachedToTarget",
      params: {
        sessionId: SESSION_ID,
        targetInfo: { targetId: "target-1", type: "page" },
        waitingForDebugger: false,
      },
    });
    return;
  }
  if (command.method === "Page.navigate") {
    handle.deliver({
      method: "Network.responseReceived",
      sessionId: SESSION_ID,
      params: {
        type: "Document",
        frameId: "frame-1",
        loaderId: "loader-1",
        response: { url: PAGE_URL, status: 200 },
      },
    });
    handle.deliver({ method: "Page.loadEventFired", sessionId: SESSION_ID, params: {} });
  }
}

/** A DNS resolver backed by a fixed table; each instance has its own 60 second cache. */
function mapDns(entries: Record<string, string[]> = {}) {
  let calls = 0;
  const resolver = async (host: string) => {
    calls++;
    const addresses = entries[host];
    if (!addresses) throw new Error(`no such host ${host}`);
    return addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
  return { resolver, callCount: () => calls };
}

interface Harness {
  service: IsolatedBrowserService;
  launcher: FakeLauncher;
  events: IsolatedBrowserEvent[];
  handle(): FakeBrowserHandle;
}

function makeService(
  options: Partial<IsolatedBrowserOptions> & {
    dnsEntries?: Record<string, string[]>;
    launcherBinaryPath?: string | null;
  } = {},
): Harness {
  const dns = mapDns(options.dnsEntries ?? { [OPEN_HOST]: ["93.184.216.34"] });
  const events: IsolatedBrowserEvent[] = [];
  const launcher = new FakeLauncher(options.launcherBinaryPath);
  const { dnsEntries: _dnsEntries, launcherBinaryPath: _launcherBinaryPath, ...serviceOptions } = options;
  const service = new IsolatedBrowserService({
    ...serviceOptions,
    launch: launcher,
    dnsLookup: dns.resolver,
  });
  service.onEvent = (event) => events.push(event);
  return {
    service,
    launcher,
    events,
    handle: () => {
      const handle = launcher.handles.at(-1);
      if (!handle) throw new Error("Browser was not started");
      return handle;
    },
  };
}

/** A minimal but structurally valid PNG, encoded the way CDP answers captureScreenshot. */
function pngBase64(width: number, height: number): string {
  const buffer = Buffer.alloc(24);
  buffer.write("89504e470d0a1a0a", 0, "hex");
  buffer.writeUInt32BE(13, 8);
  buffer.write("IHDR", 12, "ascii");
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer.toString("base64");
}

describe("the URL guard of the isolated browser", () => {
  test("accepts a public https address", () => {
    const parsed = validateBrowserUrl("https://example.com/a/page?q=1");
    expect(parsed.protocol).toBe("https:");
    expect(parsed.hostname).toBe("example.com");
    expect(validateBrowserUrl("http://example.com/").protocol).toBe("http:");
  });

  test("rejects credentials, IP literals, explicit ports, localhost and internal names", () => {
    expect(() => validateBrowserUrl("http://user:pass@example.com/")).toThrow("Credentials");
    expect(() => validateBrowserUrl("https://93.184.216.34/")).toThrow();
    expect(() => validateBrowserUrl("https://[::1]/")).toThrow();
    expect(() => validateBrowserUrl("https://2130706433/")).toThrow();
    expect(() => validateBrowserUrl("https://example.com:8443/")).toThrow("port");
    expect(() => validateBrowserUrl("https://localhost/x")).toThrow();
    expect(() => validateBrowserUrl("https://printer.local/")).toThrow();
    expect(() => validateBrowserUrl("https://box.internal/")).toThrow();
    expect(() => validateBrowserUrl("https://mine.localhost/")).toThrow();
    expect(() => validateBrowserUrl("ftp://example.com/")).toThrow("http and https");
    expect(() => validateBrowserUrl("")).toThrow();
    expect(() => validateBrowserUrl("not a url at all")).toThrow();
  });

  test("confirms a public DNS answer and refuses a private one or an unresolvable name", async () => {
    const public_ = mapDns({ "pub.test": ["1.2.3.4"] });
    const parsed = await isPublicHttpUrl("https://pub.test/", public_.resolver);
    expect(parsed.hostname).toBe("pub.test");

    const private_ = mapDns({ "priv.test": ["10.0.0.5"] });
    await expect(isPublicHttpUrl("https://priv.test/", private_.resolver)).rejects.toThrow(
      "private or reserved",
    );

    const silent = mapDns({});
    await expect(isPublicHttpUrl("https://ghost.test/", silent.resolver)).rejects.toThrow("resolve");

    // A refused host keeps its verdict for the cache window: the resolver is called once.
    await expect(isPublicHttpUrl("https://priv.test/", private_.resolver)).rejects.toThrow();
    expect(private_.callCount()).toBe(1);
    await isPublicHttpUrl("https://pub.test/", public_.resolver);
    expect(public_.callCount()).toBe(1);
  });

  test("validates the Docker image override and keeps a strict default", () => {
    const varName = "THINNY_BROWSER_DOCKER_IMAGE";
    const previous = process.env[varName];
    try {
      delete process.env[varName];
      expect(resolveDockerImageName()).toBe("zenika/alpine-chrome:latest");
      process.env[varName] = "ghcr.io/owner/image:v1";
      expect(resolveDockerImageName()).toBe("ghcr.io/owner/image:v1");
      process.env[varName] = "bad image; rm -rf /";
      expect(() => resolveDockerImageName()).toThrow(varName);
    } finally {
      if (previous === undefined) delete process.env[varName];
      else process.env[varName] = previous;
    }
  });
});

describe("the isolated browser session over a fake transport", () => {
  test("opens a public page: guard, navigate, and the title come back", async () => {
    const { service, launcher, events } = makeService();
    const statusBefore = service.status();
    expect(statusBefore.running).toBe(false);
    expect(statusBefore.currentUrl).toBe(null);
    expect(statusBefore.lastError).toBe(null);
    expect(statusBefore.available).toBe(true);

    const opened = await service.open(PAGE_URL);
    expect(opened).toEqual({ url: PAGE_URL, title: PAGE_TITLE, status: 200 });
    expect(events.some((event) => event.type === "opened" && event.url === PAGE_URL)).toBe(true);

    const handle = launcher.handles[0]!;
    // Every command is one JSON message terminated by a NUL byte.
    expect(handle.sent.length).toBeGreaterThan(0);
    const navigate = handle.commands("Page.navigate")[0]!;
    expect(navigate.sessionId).toBe(SESSION_ID);
    expect((navigate.params as { url?: string }).url).toBe(PAGE_URL);
    expect(handle.commands("Fetch.enable").length).toBe(1);
    expect(handle.commands("Network.setBypassServiceWorker")[0]?.params).toEqual({ bypass: true });

    const during = service.status();
    expect(during.running).toBe(true);
    expect(during.currentUrl).toBe(PAGE_URL);
    expect(during.lastError).toBe(null);
  });

  test("a paused request to a private address is failed and reported, a public one goes through", async () => {
    const { service, launcher, events } = makeService({
      dnsEntries: {
        [OPEN_HOST]: ["93.184.216.34"],
        [PRIVATE_HOST]: ["192.168.1.7"],
        [ALLOWED_HOST]: ["1.2.3.4"],
      },
    });
    await service.open(PAGE_URL);
    const handle = launcher.handles[0]!;

    handle.deliver({
      method: "Fetch.requestPaused",
      sessionId: SESSION_ID,
      params: { requestId: "req-1", request: { url: `http://${PRIVATE_HOST}/secret` } },
    });
    handle.deliver({
      method: "Fetch.requestPaused",
      sessionId: SESSION_ID,
      params: { requestId: "req-2", request: { url: `http://${ALLOWED_HOST}/style.css` } },
    });
    await Bun.sleep(20);

    const failed = handle.commands("Fetch.failRequest")[0];
    expect(failed?.params).toEqual({ requestId: "req-1", errorReason: "BlockedByClient" });
    const continued = handle.commands("Fetch.continueRequest")[0];
    expect(continued?.params).toEqual({ requestId: "req-2" });
    expect(
      events.some((event) => event.type === "blocked" && event.url === `http://${PRIVATE_HOST}/secret`),
    ).toBe(true);
    expect(service.status().lastError).toBe(null);
  });

  test("a frame or a worker of the page waits for the guard, and its own private request is failed", async () => {
    const { service, launcher, events } = makeService({
      dnsEntries: { [OPEN_HOST]: ["93.184.216.34"], [PRIVATE_HOST]: ["192.168.1.7"] },
    });
    await service.open(PAGE_URL);
    const handle = launcher.handles[0]!;

    handle.deliver({
      method: "Target.attachedToTarget",
      sessionId: SESSION_ID,
      params: {
        sessionId: "child-1",
        targetInfo: { targetId: "frame-1", type: "iframe" },
        waitingForDebugger: true,
      },
    });
    await Bun.sleep(20);

    const index = (method: string, sessionId: string) =>
      handle.sent.findIndex((message) => message.method === method && message.sessionId === sessionId);
    expect(index("Fetch.enable", "child-1")).toBeGreaterThan(-1);
    expect(index("Page.addScriptToEvaluateOnNewDocument", "child-1")).toBeGreaterThan(-1);
    // The frame starts only once its guard is in place.
    expect(index("Fetch.enable", "child-1")).toBeLessThan(index("Runtime.runIfWaitingForDebugger", "child-1"));
    expect(handle.commands("Fetch.enable")).toHaveLength(2);
    expect(handle.commands("Browser.setDownloadBehavior")[0]?.params).toEqual({ behavior: "deny" });
    expect(String(handle.commands("Page.addScriptToEvaluateOnNewDocument")[0]?.params?.source)).toContain(
      "'open'",
    );

    handle.deliver({
      method: "Fetch.requestPaused",
      sessionId: "child-1",
      params: { requestId: "req-9", request: { url: `http://${PRIVATE_HOST}/from-the-frame` } },
    });
    await Bun.sleep(20);
    const failed = handle.commands("Fetch.failRequest").find((command) => command.sessionId === "child-1");
    expect(failed?.params).toEqual({ requestId: "req-9", errorReason: "BlockedByClient" });
    expect(events.some((event) => event.type === "blocked" && event.url?.endsWith("/from-the-frame"))).toBe(true);
  });

  test("a page that opens another one gets it closed, and keeps working", async () => {
    const { service, launcher } = makeService();
    await service.open(PAGE_URL);
    const handle = launcher.handles[0]!;

    handle.deliver({
      method: "Target.attachedToTarget",
      params: {
        sessionId: "popup-1",
        targetInfo: { targetId: "popup-1", type: "page" },
        waitingForDebugger: true,
      },
    });
    handle.deliver({
      method: "Target.attachedToTarget",
      params: {
        sessionId: "ui-1",
        targetInfo: { targetId: "ui-1", type: "browser_ui" },
        waitingForDebugger: true,
      },
    });
    await Bun.sleep(20);

    expect(handle.commands("Target.closeTarget")[0]?.params).toEqual({ targetId: "popup-1" });
    // The popup is never let go, and never guarded as if it were a page of ours.
    expect(handle.sent.some((message) => message.sessionId === "popup-1")).toBe(false);
    // The interface of the browser is only let go: guarding it froze the navigations of the page.
    expect(handle.sent.filter((message) => message.sessionId === "ui-1").map((message) => message.method)).toEqual([
      "Runtime.runIfWaitingForDebugger",
    ]);
    expect((await service.readText()).text).toBe(PAGE_TEXT);
    expect(service.status().running).toBe(true);
  });

  test("readText returns the page data and caps its length", async () => {
    const { service, launcher } = makeService();
    await service.open(PAGE_URL);
    const handle = launcher.handles[0]!;
    const full = await service.readText();
    expect(full).toEqual({ url: PAGE_URL, title: PAGE_TITLE, text: PAGE_TEXT });
    const trimmed = await service.readText(10);
    expect(trimmed.text).toBe(PAGE_TEXT.slice(0, 10));
    expect(handle.commands("Runtime.evaluate").length).toBeGreaterThanOrEqual(2);
  });

  test("click scrolls into view and sends real mouse events at the element center", async () => {
    const { service, launcher } = makeService();
    await service.open(PAGE_URL);
    const handle = launcher.handles[0]!;
    const result = await service.click("#swap");
    expect(result.ok).toBe(true);
    const clicks = handle.commands("Input.dispatchMouseEvent");
    expect(clicks.map((command) => (command.params as { type?: string }).type)).toEqual([
      "mouseMoved",
      "mousePressed",
      "mouseReleased",
    ]);
    const pressed = clicks[1]!.params as { x?: number; y?: number; button?: string; clickCount?: number };
    const released = clicks[2]!.params as typeof pressed;
    for (const params of [pressed, released]) {
      expect(params.x).toBe(40);
      expect(params.y).toBe(30);
      expect(params.button).toBe("left");
      expect(params.clickCount).toBe(1);
    }
    // The move that precedes the press carries no button.
    expect((clicks[0]!.params as { button?: string }).button).toBe("none");
    const missing = await service.click("#does-not-exist");
    expect(missing.ok).toBe(false);
  });

  test("type focuses the element and inserts the text", async () => {
    const { service, launcher } = makeService();
    await service.open(PAGE_URL);
    const handle = launcher.handles[0]!;
    const result = await service.type("#field", "bonjour");
    expect(result.ok).toBe(true);
    const inserts = handle.commands("Input.insertText");
    expect(inserts.length).toBe(1);
    expect((inserts[0]!.params as { text?: string }).text).toBe("bonjour");
    const focused = handle.commands("Runtime.evaluate").some((command) =>
      String((command.params as { expression?: string }).expression).includes("#field"),
    );
    expect(focused).toBe(true);
  });

  test("screenshot writes a PNG under the screenshot folder and reports its size", async () => {
    dir = mkdtempSync(join(tmpdir(), "isolated-browser-test-"));
    const shots = join(dir, "shots");
    const { service, launcher } = makeService({ screenshotDir: shots });
    await service.open(PAGE_URL);
    const handle = launcher.handles[0]!;
    handle.responder = (command) =>
      command.method === "Page.captureScreenshot" ? { data: pngBase64(320, 200) } : null;
    const shot = await service.screenshot();
    expect(shot.width).toBe(320);
    expect(shot.height).toBe(200);
    expect(shot.path.startsWith(shots)).toBe(true);
    expect(existsSync(shot.path)).toBe(true);
  });

  test("close kills the process, removes the throwaway profile, and the status says so", async () => {
    const { service, launcher, events, handle } = makeService();
    await service.open(PAGE_URL);
    const profile = handle().profileDir!;
    expect(profile.startsWith(tmpdir())).toBe(true);
    expect(existsSync(profile)).toBe(true);

    const before = service.status();
    expect(before.running).toBe(true);
    expect(before.currentUrl).toBe(PAGE_URL);

    await service.close();
    expect(handle().killed).toBe(true);
    expect(existsSync(profile)).toBe(false);
    const after = service.status();
    expect(after.running).toBe(false);
    expect(after.currentUrl).toBe(null);
    expect(events.filter((event) => event.type === "closed").length).toBe(1);
    expect(launcher.handles.length).toBe(1);
    // A second close is a no-op, not a second kill.
    await service.close();
    expect(launcher.handles.length).toBe(1);
  });

  test("the session closes itself after the idle delay and frees the profile", async () => {
    const { service, events, handle } = makeService({ idleMs: 30 });
    await service.open(PAGE_URL);
    const profile = handle().profileDir!;
    expect(service.status().running).toBe(true);
    await Bun.sleep(150);
    expect(service.status().running).toBe(false);
    expect(existsSync(profile)).toBe(false);
    expect(events.some((event) => event.type === "closed")).toBe(true);
  });

  test("an unusable URL is refused before the browser even starts", async () => {
    const { service, launcher } = makeService();
    await expect(service.open(`http://${PRIVATE_HOST}/`)).rejects.toThrow();
    expect(launcher.handles.length).toBe(0);
    expect(service.status().running).toBe(false);
  });

  test("the docker runner runs over the injected fake transport without a local profile", async () => {
    const { service, launcher } = makeService({ runner: "docker" });
    const statusBefore = service.status();
    expect(statusBefore.runner).toBe("docker");
    expect(statusBefore.available).toBe(true);
    await service.open(PAGE_URL);
    expect(launcher.lastContext?.runner).toBe("docker");
    expect(launcher.lastContext?.profileDir).toBe(null);
    expect(launcher.handles[0]!.profileDir).toBe(null);
    expect(service.status().running).toBe(true);
    await service.close();
    expect(service.status().running).toBe(false);
  });
});

describe("what Chrome of this Mac is started with", () => {
  test("keeps its encryption key out of the Keychain, since its HOME has none", () => {
    // With a real Keychain lookup, macOS opened a dialog ("A keychain cannot be found to store Chrome")
    // and held the browser until someone answered it.
    const args = chromeRunnerArgs("/tmp/thinny-browser-example");
    expect(args).toContain("--use-mock-keychain");
    expect(args).toContain("--user-data-dir=/tmp/thinny-browser-example");
  });

  test("the lookup of the browser also covers the machines of Linux", () => {
    const linuxBins = CHROME_CANDIDATES.filter((path) => !path.startsWith("/Applications/"));
    expect(linuxBins).toEqual([
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
    ]);
  });
});

describe("the real headless Chrome", () => {
  // The page is carried as a data URL: the test needs neither a server nor the network, and
  // reads the same on a quiet machine as under load.
  const PAGE =
    "<!doctype html><html><head><title>Thinny isolated</title></head><body>" +
    '<p id="label">Bonjour</p>' +
    "<button id=\"swap\" onclick=\"document.getElementById('label').textContent = 'Change'\">Changer</button>" +
    "<input id=\"field\" oninput=\"document.getElementById('echo').textContent = 'echo:' + this.value\" />" +
    '<span id="echo"></span>' +
    "<button id=\"pop\" onclick=\"window.open('about:blank', '_blank')\">Popup</button>" +
    '<a id="tab" href="about:blank#tab" target="_blank">Tab</a>' +
    "<iframe id=\"other\" srcdoc=\"<p>In frame</p>\"></iframe>" +
    "</body></html>";
  const REAL_PAGE_URL = "data:text/html;charset=utf-8," + encodeURIComponent(PAGE);

  test.skipIf(!existsSync(REAL_CHROME))(
    "opens, reads, clicks, types, screenshots, guards its frames and its popups, and cleans its profile",
    async () => {
      dir = mkdtempSync(join(tmpdir(), "isolated-browser-real-"));
      const shots = join(dir, "shots");
      const lines: string[] = [];
      const events: IsolatedBrowserEvent[] = [];
      const service = new IsolatedBrowserService({
        allowLoopbackForTests: true,
        screenshotDir: shots,
        log: (line) => lines.push(line),
      });
      service.onEvent = (event) => events.push(event);

      try {
        await expect(service.readText()).rejects.toThrow("not running");
        const opened = await service.open(REAL_PAGE_URL);
        expect(opened.title).toBe("Thinny isolated");
        expect(opened.url.startsWith("data:text/html")).toBe(true);
        expect(service.status().running).toBe(true);
        expect(await service.click("#pop")).toMatchObject({ ok: true });
        expect(await service.click("#tab")).toMatchObject({ ok: true });
        // The frame's request to a private address was stopped, and the page goes on after its popups.
        await Bun.sleep(1200);
        expect((await service.readText()).text).toContain("Bonjour");

        const text = await service.readText();
        expect(text.text).toContain("Bonjour");

        const clicked = await service.click("#swap");
        expect(clicked.ok).toBe(true);
        await Bun.sleep(100);
        expect((await service.readText()).text).toContain("Change");

        const typed = await service.type("#field", "hello thinny");
        expect(typed.ok).toBe(true);
        await Bun.sleep(100);
        expect((await service.readText()).text).toContain("echo:hello thinny");

        const shot = await service.screenshot();
        expect(existsSync(shot.path)).toBe(true);
        expect(shot.width).toBeGreaterThan(0);
        expect(shot.height).toBeGreaterThan(0);

        const startedLine = lines.find((line) => line.includes("profile=")) ?? "";
        const profile = startedLine.match(/profile=(\S+)/)?.[1] ?? "";
        expect(profile.startsWith(tmpdir())).toBe(true);
        expect(existsSync(profile)).toBe(true);

        await service.close();
        expect(existsSync(profile)).toBe(false);
        expect(service.status().running).toBe(false);
        expect(events.some((event) => event.type === "opened")).toBe(true);
        expect(events.some((event) => event.type === "closed")).toBe(true);
        // A page that asks for nothing is stopped for nothing: what the guard stops is covered
        // above over the fake transport.
        expect(events.filter((event) => event.type === "blocked")).toEqual([]);
        expect(lines.some((line) => line.includes("closed an extra page"))).toBe(true);
        expect(lines.some((line) => line.includes("skipped") || line.includes("unguarded"))).toBe(false);
      } finally {
        await service.close().catch(() => undefined);
      }
    },
    // A cold Chrome start can take a while on a loaded machine: 2 s when idle, far more otherwise.
    90_000,
  );
});
