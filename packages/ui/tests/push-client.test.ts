import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  PUSH_WORKER_URL,
  PushSubscribeError,
  pushState,
  registerPushWorker,
  subscribeToPush,
  unsubscribeFromPush,
} from "../src/push-client";

// The client of the push messages, read without a browser: the capabilities, the permission and
// the daemon are fakes held on the globals, saved and given back at the end, so the files that
// run after this one find the console without a window exactly as they expect it. No call here
// reaches a network: the fetch of the page is held by the test.

const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "navigator", "Notification", "fetch"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];

afterAll(() => {
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

/** The base and the token a test hands to the client when it does not read them from the page. */
const BASE = "https://phone.example.test";
const TOKEN = "tdv_token-of-the-test";
const PUBLIC_KEY = "B-public-key-of-the-test";

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

let calls: RecordedCall[] = [];

/** The subscription a fake browser would hand back: the shape `toJSON` gives the route. */
interface FakeSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  toJSON(): { endpoint: string; keys: { p256dh: string; auth: string } };
  unsubscribe(): Promise<boolean>;
  unsubscribed: boolean;
}

function makeSubscription(): FakeSubscription {
  const sub: FakeSubscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    keys: { p256dh: "B-p256dh-of-the-test", auth: "auth-of-the-test" },
    toJSON() {
      return { endpoint: this.endpoint, keys: this.keys };
    },
    unsubscribe: async () => {
      sub.unsubscribed = true;
      return true;
    },
    unsubscribed: false,
  };
  return sub;
}

interface FakeRegistration {
  pushManager: {
    subscribe(options: Record<string, unknown>): Promise<FakeSubscription>;
    getSubscription(): Promise<FakeSubscription | null>;
  };
}

interface PushEnv {
  /** `window.isSecureContext`. False keeps every door closed. */
  secure?: boolean;
  /** `"PushManager" in window`. */
  pushManager?: boolean;
  /** `"Notification" in window`. */
  notification?: boolean;
  /** `"serviceWorker" in navigator`. */
  worker?: boolean;
  /** `Notification.permission`. */
  permission?: "granted" | "denied" | "default";
  /** What `Notification.requestPermission` answers. */
  requestPermission?: () => Promise<NotificationPermission>;
  /** The worker container of the page. A ready that never settles keeps a lost call silent. */
  serviceWorker?: Partial<ServiceWorkerContainer>;
  /** The fetch of the page: it records what the client asked and answers what the test says. */
  fetch?: (url: string, init?: RequestInit) => Response | Promise<Response>;
  /** The storage the token of the phone is read from, when the caller gives none. */
  token?: string | null;
}

function install(env: PushEnv = {}): void {
  calls = [];
  const win: Record<string, unknown> = {
    isSecureContext: env.secure ?? true,
    location: { protocol: "https:", origin: BASE },
    localStorage: { getItem: (key: string) => (key === "thinnytt_device_token" ? env.token ?? null : null) },
  };
  if (env.pushManager !== false) win.PushManager = class {};
  if (env.notification !== false) {
    win.Notification = {
      permission: env.permission ?? "default",
      requestPermission: env.requestPermission ?? (async () => "granted"),
    };
    globalAny.Notification = win.Notification;
  } else {
    delete globalAny.Notification;
  }
  globalAny.window = win;
  globalAny.navigator = env.worker === false
    ? {}
    : {
        serviceWorker: env.serviceWorker ?? {
          // A ready that never settles: a test that must not reach it never hangs.
          ready: new Promise(() => undefined),
          getRegistration: async () => undefined,
        },
      };
  globalAny.fetch = env.fetch ?? (async () => {
    throw new Error("no daemon in this test");
  }) as typeof fetch;
}

function recordFetch(answer: (url: string, init?: RequestInit) => Response | Promise<Response>): void {
  globalAny.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return await answer(url, init);
  }) as typeof fetch;
}

function jsonAnswer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * The daemon of a test that answers the two routes of the push by name: the key of VAPID, and
 * whether it holds a subscription for this phone (the question the second ear alone may ask).
 */
function answerDaemon(routes: { publicKey?: string | null; subscribed?: boolean; subscribeStatus?: number }): void {
  recordFetch(async (url) => {
    if (url.endsWith("/api/push/public-key")) {
      return jsonAnswer({ publicKey: routes.publicKey ?? null });
    }
    if (url.endsWith("/api/push/subscribe")) {
      return jsonAnswer({ subscribed: routes.subscribed === true }, routes.subscribeStatus ?? 200);
    }
    throw new Error(`the test holds no answer for ${url}`);
  });
}

/** The service worker container a test holds: a ready it controls, and a register it counts. */
function workerWithRegistration(registration: FakeRegistration | null): {
  serviceWorker: Partial<ServiceWorkerContainer>;
  registration: FakeRegistration | null;
} {
  const holder: { registration: FakeRegistration | null } = { registration };
  const serviceWorker: Partial<ServiceWorkerContainer> = {
    ready: new Promise((resolve) => {
      setTimeout(() => resolve(holder.registration as unknown as ServiceWorkerRegistration), 0);
    }),
    getRegistration: async () => holder.registration as unknown as ServiceWorkerRegistration,
  };
  return { serviceWorker, registration };
}

function bearerOf(init: RequestInit | undefined): string {
  return new Headers(init?.headers).get("Authorization") ?? "";
}

describe("pushState", () => {
  test("without PushManager, without Notification or without a worker: unsupported", async () => {
    install({ pushManager: false });
    expect(await pushState(BASE, TOKEN)).toBe("unsupported");
    install({ notification: false });
    expect(await pushState(BASE, TOKEN)).toBe("unsupported");
    install({ worker: false });
    expect(await pushState(BASE, TOKEN)).toBe("unsupported");
  });

  test("on a page that is not secure: insecure, and nothing is asked of anyone", async () => {
    let asked = false;
    install({
      secure: false,
      requestPermission: async () => {
        asked = true;
        return "granted";
      },
    });
    expect(await pushState(BASE, TOKEN)).toBe("insecure");
    expect(asked).toBe(false);
    expect(calls).toEqual([]);
  });

  test("a permission refused in the browser: denied, and the daemon is not read", async () => {
    install({ permission: "denied" });
    expect(await pushState(BASE, TOKEN)).toBe("denied");
    expect(calls).toEqual([]);
  });

  test("push off on the daemon: off", async () => {
    install({});
    recordFetch(async () => jsonAnswer({ publicKey: null }));
    expect(await pushState(BASE, TOKEN)).toBe("off");
    expect(calls).toEqual([{ url: `${BASE}/api/push/public-key`, init: expect.anything() }]);
    expect(bearerOf(calls[0]!.init)).toBe(`Bearer ${TOKEN}`);
  });

  test("push on and no subscription on the phone: off_for_the_phone, and the daemon is not asked about the phone", async () => {
    install({ worker: undefined });
    answerDaemon({ publicKey: PUBLIC_KEY });
    expect(await pushState(BASE, TOKEN)).toBe("off_for_the_phone");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${BASE}/api/push/public-key`);
  });

  test("push on, a subscription in the browser and one in the daemon: on", async () => {
    const registration = { pushManager: { subscribe: async () => makeSubscription(), getSubscription: async () => makeSubscription() } };
    install({ serviceWorker: { ready: Promise.resolve(registration as unknown as ServiceWorkerRegistration), getRegistration: async () => registration as unknown as ServiceWorkerRegistration } });
    answerDaemon({ publicKey: PUBLIC_KEY, subscribed: true });
    expect(await pushState(BASE, TOKEN)).toBe("on");
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe(`${BASE}/api/push/subscribe`);
    expect(bearerOf(calls[1]!.init)).toBe(`Bearer ${TOKEN}`);
  });

  test("a subscription the browser kept and the daemon lost: off_for_the_phone, and the row may subscribe again", async () => {
    // The setting went off and on on the Mac (or a removal from it): the browser holds its
    // subscription, the daemon holds none. The phone is not subscribed as far as the daemon
    // knows, and the state says so instead of reading the browser alone.
    const registration = { pushManager: { subscribe: async () => makeSubscription(), getSubscription: async () => makeSubscription() } };
    install({ serviceWorker: { ready: Promise.resolve(registration as unknown as ServiceWorkerRegistration), getRegistration: async () => registration as unknown as ServiceWorkerRegistration } });
    answerDaemon({ publicKey: PUBLIC_KEY, subscribed: false });
    expect(await pushState(BASE, TOKEN)).toBe("off_for_the_phone");
  });

  test("the daemon refuses the question about the phone: the error reaches the caller, no state is guessed", async () => {
    const registration = { pushManager: { subscribe: async () => makeSubscription(), getSubscription: async () => makeSubscription() } };
    install({ serviceWorker: { ready: Promise.resolve(registration as unknown as ServiceWorkerRegistration), getRegistration: async () => registration as unknown as ServiceWorkerRegistration } });
    answerDaemon({ publicKey: PUBLIC_KEY, subscribeStatus: 403 });
    expect(async () => {
      await pushState(BASE, TOKEN);
    }).toThrow();
  });

  test("a daemon that does not answer: the error reaches the caller", async () => {
    install({});
    expect(async () => {
      await pushState(BASE, TOKEN);
    }).toThrow();
  });

  test("the address and the token of the phone are read from the page when none is given", async () => {
    install({ token: "tdv_token-from-the-storage" });
    recordFetch(async () => jsonAnswer({ publicKey: PUBLIC_KEY }));
    await pushState();
    expect(calls[0]!.url).toBe(`${BASE}/api/push/public-key`);
    expect(bearerOf(calls[0]!.init)).toBe("Bearer tdv_token-from-the-storage");
  });
});

describe("subscribeToPush", () => {
  test("it asks, subscribes with the key of the daemon, and posts what the browser gave, with the token of the phone", async () => {
    const sub = makeSubscription();
    let subscribeOptions: Record<string, unknown> | null = null;
    const registration: FakeRegistration = {
      pushManager: {
        subscribe: async (options) => {
          subscribeOptions = options;
          return sub;
        },
        getSubscription: async () => null,
      },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker });
    recordFetch(async () => jsonAnswer({ ok: true, id: "s1" }));
    const state = await subscribeToPush(BASE, TOKEN, PUBLIC_KEY);
    expect(state).toBe("on");
    expect(subscribeOptions).toEqual({ userVisibleOnly: true, applicationServerKey: PUBLIC_KEY });
    expect(calls).toEqual([{ url: `${BASE}/api/push/subscribe`, init: expect.anything() }]);
    expect(calls[0]!.init!.method).toBe("POST");
    expect(bearerOf(calls[0]!.init)).toBe(`Bearer ${TOKEN}`);
    expect(new Headers(calls[0]!.init!.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual(sub.toJSON());
  });

  test("a permission refused in the browser: denied, and the browser never subscribes", async () => {
    let subscribed = false;
    const registration: FakeRegistration = {
      pushManager: {
        subscribe: async () => {
          subscribed = true;
          return makeSubscription();
        },
        getSubscription: async () => null,
      },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker, requestPermission: async () => "denied" });
    expect(await subscribeToPush(BASE, TOKEN, PUBLIC_KEY)).toBe("denied");
    expect(subscribed).toBe(false);
    expect(calls).toEqual([]);
  });

  test("push off on the daemon (409): off, and the browser keeps no subscription the daemon never stored", async () => {
    const fresh = makeSubscription();
    const registration: FakeRegistration = {
      pushManager: { subscribe: async () => fresh, getSubscription: async () => null },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker });
    recordFetch(async () => jsonAnswer({ error: "Push notifications are off" }, 409));
    expect(await subscribeToPush(BASE, TOKEN, PUBLIC_KEY)).toBe("off");
    expect(fresh.unsubscribed).toBe(true);
  });

  test("push off on the daemon (409) and a browser that refuses to let the fresh subscription go: off all the same", async () => {
    // The owner must hear that push is off on the Mac. What the browser kept against its will is
    // read the next time the setting is on: a subscription without a row reads as not subscribed.
    const fresh = makeSubscription();
    fresh.unsubscribe = async () => {
      throw new Error("the browser would not let it go");
    };
    const registration: FakeRegistration = {
      pushManager: { subscribe: async () => fresh, getSubscription: async () => null },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker });
    recordFetch(async () => jsonAnswer({ error: "Push notifications are off" }, 409));
    expect(await subscribeToPush(BASE, TOKEN, PUBLIC_KEY)).toBe("off");
  });

  test("a read of the subscription the browser holds that never settles: the wait is bounded, and the error names the browser", async () => {
    install({
      serviceWorker: {
        ready: new Promise(() => undefined),
        getRegistration: () => new Promise(() => undefined),
      },
      requestPermission: async () => "granted",
    });
    recordFetch(async () => {
      throw new Error("no daemon should be asked");
    });
    try {
      await subscribeToPush(BASE, TOKEN, PUBLIC_KEY, 40);
      throw new Error("the test should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PushSubscribeError);
      expect((err as PushSubscribeError).side).toBe("browser");
    }
    expect(calls).toEqual([]);
  });

  test("a subscription the browser already held is let go, and a fresh one is taken with the key of the daemon", async () => {
    // The daemon forgot the old subscription (the setting went off and on): the browser must not
    // keep it, and the key the daemon serves now may not be the one the old one was taken with.
    const held = makeSubscription();
    held.endpoint = "https://fcm.googleapis.com/fcm/send/old";
    const fresh = makeSubscription();
    let subscribeOptions: Record<string, unknown> | null = null;
    const registration: FakeRegistration = {
      pushManager: {
        subscribe: async (options) => {
          subscribeOptions = options;
          return fresh;
        },
        getSubscription: async () => held,
      },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker });
    recordFetch(async () => jsonAnswer({ ok: true, id: "s2" }));
    expect(await subscribeToPush(BASE, TOKEN, PUBLIC_KEY)).toBe("on");
    expect(held.unsubscribed).toBe(true);
    expect(fresh.unsubscribed).toBe(false);
    expect(subscribeOptions).toEqual({ userVisibleOnly: true, applicationServerKey: PUBLIC_KEY });
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual(fresh.toJSON());
  });

  test("the permission itself fails in the browser: the error names the browser, and nothing is subscribed", async () => {
    let subscribed = false;
    const registration: FakeRegistration = {
      pushManager: {
        subscribe: async () => {
          subscribed = true;
          return makeSubscription();
        },
        getSubscription: async () => null,
      },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({
      serviceWorker,
      requestPermission: async () => {
        throw new Error("the prompt could not be shown");
      },
    });
    try {
      await subscribeToPush(BASE, TOKEN, PUBLIC_KEY);
      throw new Error("the test should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PushSubscribeError);
      expect((err as PushSubscribeError).side).toBe("browser");
    }
    expect(subscribed).toBe(false);
    expect(calls).toEqual([]);
  });

  test("a worker that never becomes ready: the wait is bounded, and the error names the browser", async () => {
    let asked = false;
    install({
      serviceWorker: {
        ready: new Promise(() => undefined),
        getRegistration: async () => null,
      },
      requestPermission: async () => {
        asked = true;
        return "granted";
      },
    });
    recordFetch(async () => {
      throw new Error("no daemon should be asked");
    });
    try {
      await subscribeToPush(BASE, TOKEN, PUBLIC_KEY, 40);
      throw new Error("the test should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PushSubscribeError);
      expect((err as PushSubscribeError).side).toBe("browser");
    }
    expect(asked).toBe(true);
  });

  test("the browser refuses the subscription (a private window): the error names the browser", async () => {
    const registration: FakeRegistration = {
      pushManager: {
        subscribe: async () => {
          throw new Error("the Push API is not available here");
        },
        getSubscription: async () => null,
      },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker });
    recordFetch(async () => {
      throw new Error("no daemon should be asked");
    });
    try {
      await subscribeToPush(BASE, TOKEN, PUBLIC_KEY);
      throw new Error("the test should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PushSubscribeError);
      expect((err as PushSubscribeError).side).toBe("browser");
    }
    expect(calls).toEqual([]);
  });

  test("a subscription that never comes: the wait is bounded, and the error names the browser", async () => {
    const registration: FakeRegistration = {
      pushManager: {
        subscribe: async () => new Promise(() => undefined),
        getSubscription: async () => null,
      },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker });
    recordFetch(async () => {
      throw new Error("no daemon should be asked");
    });
    try {
      await subscribeToPush(BASE, TOKEN, PUBLIC_KEY, 40);
      throw new Error("the test should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PushSubscribeError);
      expect((err as PushSubscribeError).side).toBe("browser");
    }
    expect(calls).toEqual([]);
  });

  test("an answer of the daemon that is not ok: the error names the daemon", async () => {
    const registration: FakeRegistration = {
      pushManager: { subscribe: async () => makeSubscription(), getSubscription: async () => null },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker });
    recordFetch(async () => jsonAnswer({ error: "Unknown device" }, 403));
    try {
      await subscribeToPush(BASE, TOKEN, PUBLIC_KEY);
      throw new Error("the test should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PushSubscribeError);
      expect((err as PushSubscribeError).side).toBe("daemon");
      expect((err as PushSubscribeError).message).toContain("403");
    }
  });

  test("a fetch that cannot leave: the error names the network", async () => {
    const registration: FakeRegistration = {
      pushManager: { subscribe: async () => makeSubscription(), getSubscription: async () => null },
    };
    const { serviceWorker } = workerWithRegistration(registration);
    install({ serviceWorker });
    recordFetch(async () => {
      throw new Error("the network is down");
    });
    try {
      await subscribeToPush(BASE, TOKEN, PUBLIC_KEY);
      throw new Error("the test should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PushSubscribeError);
      expect((err as PushSubscribeError).side).toBe("network");
    }
  });

  test("an insecure page: insecure, and the permission is never asked", async () => {
    let asked = false;
    install({ secure: false, requestPermission: async () => {
      asked = true;
      return "granted";
    } });
    expect(await subscribeToPush(BASE, TOKEN, PUBLIC_KEY)).toBe("insecure");
    expect(asked).toBe(false);
    expect(calls).toEqual([]);
  });

  test("an unsupported browser: unsupported, before anything else", async () => {
    install({ pushManager: false });
    expect(await subscribeToPush(BASE, TOKEN, PUBLIC_KEY)).toBe("unsupported");
    expect(calls).toEqual([]);
  });
});

describe("unsubscribeFromPush", () => {
  test("it tells the route and the browser, with the token of the phone", async () => {
    const sub = makeSubscription();
    const registration: FakeRegistration = {
      pushManager: { subscribe: async () => sub, getSubscription: async () => sub },
    };
    install({
      serviceWorker: {
        ready: Promise.resolve(registration as unknown as ServiceWorkerRegistration),
        getRegistration: async () => registration as unknown as ServiceWorkerRegistration,
      },
    });
    recordFetch(async () => jsonAnswer({ ok: true, removed: 1 }));
    await unsubscribeFromPush(BASE, TOKEN);
    expect(calls).toEqual([{ url: `${BASE}/api/push/subscribe`, init: expect.anything() }]);
    expect(calls[0]!.init!.method).toBe("DELETE");
    expect(bearerOf(calls[0]!.init)).toBe(`Bearer ${TOKEN}`);
    expect(sub.unsubscribed).toBe(true);
  });

  test("without a subscription in the browser, the route is told all the same", async () => {
    const registration: FakeRegistration = {
      pushManager: { subscribe: async () => makeSubscription(), getSubscription: async () => null },
    };
    install({
      serviceWorker: {
        ready: Promise.resolve(registration as unknown as ServiceWorkerRegistration),
        getRegistration: async () => registration as unknown as ServiceWorkerRegistration,
      },
    });
    recordFetch(async () => jsonAnswer({ ok: true, removed: 0 }));
    await unsubscribeFromPush(BASE, TOKEN);
    expect(calls.length).toBe(1);
    expect(calls[0]!.init!.method).toBe("DELETE");
  });

  test("without a worker in the page, the route is told all the same", async () => {
    install({ worker: false });
    recordFetch(async () => jsonAnswer({ ok: true, removed: 0 }));
    await unsubscribeFromPush(BASE, TOKEN);
    expect(calls.length).toBe(1);
    expect(calls[0]!.init!.method).toBe("DELETE");
    expect(bearerOf(calls[0]!.init)).toBe(`Bearer ${TOKEN}`);
  });
});

describe("registerPushWorker", () => {
  function workerThatCounts(registered: string[]): Partial<ServiceWorkerContainer> {
    return {
      register: async (scriptURL: string | URL | TrustedScriptURL) => {
        registered.push(String(scriptURL));
        return {} as ServiceWorkerRegistration;
      },
    };
  }

  test("on a secure page that holds a worker: /sw.js is registered once", async () => {
    const registered: string[] = [];
    install({ serviceWorker: workerThatCounts(registered) });
    registerPushWorker();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(registered).toEqual([PUSH_WORKER_URL]);
    expect(PUSH_WORKER_URL).toBe("/sw.js");
  });

  test("on a page that is not secure: nothing is registered", async () => {
    const registered: string[] = [];
    install({ secure: false, serviceWorker: workerThatCounts(registered) });
    registerPushWorker();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(registered).toEqual([]);
  });

  test("without a worker in the window: nothing is registered", async () => {
    const registered: string[] = [];
    install({ worker: false });
    registerPushWorker();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(registered).toEqual([]);
  });

  test("a registration the browser refuses is swallowed, not raised to the console", async () => {
    install({
      serviceWorker: {
        register: async () => {
          throw new Error("the browser refused");
        },
      } as Partial<ServiceWorkerContainer>,
    });
    expect(() => registerPushWorker()).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
});

describe("the worker file", () => {
  const workerSource = (): string => readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

  test("sw.js asks nothing, sends nothing, holds no key: no fetch( in it", () => {
    const source = workerSource();
    expect(source.includes("fetch(")).toBe(false);
    // It listens to the two events it lives for: the push, and the tap on its notification.
    expect(source).toContain('"push"');
    expect(source).toContain("notificationclick");
  });

  test("lineFor reads the kind before the state: payload.type comes before payload.state", () => {
    // The contract of the wire says it and the review proved what a state read alone would show:
    // a waiting push arrives with the state "error", and must never read as a failure. A lineFor
    // that reads the state first, or that drops the kind, turns this pin red.
    const source = workerSource();
    const kindAt = source.indexOf("payload.type");
    const stateAt = source.indexOf("payload.state");
    expect(kindAt).toBeGreaterThan(-1);
    expect(stateAt).toBeGreaterThan(kindAt);
  });

  test("urlFor builds the address of a tap with the session encoded: encodeURIComponent( is there", () => {
    // The session id is the one free string an id could carry: encoded, no &, no path, no scheme
    // can pass through, and the tap stays on the origin. Dropping the encoding turns this red.
    expect(workerSource()).toContain("encodeURIComponent(");
  });
});
