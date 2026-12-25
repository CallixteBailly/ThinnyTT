import { beforeEach, describe, expect, test } from "bun:test";
import { hostname } from "node:os";
import { ThinnyDatabase } from "../src/db";
import {
  PushNotifier,
  isPushServiceHost,
  memoryVapidKeyStore,
  pushPayloadBytes,
  type PushFetcher,
  type PushSubscriptionForDelivery,
  type PushSubscriptionStore,
  type PushTestPayload,
  type VapidKeyStore,
} from "../src/push-notifier";
import { assertPublicHostName, clearPublicHostCache, type HostLookup } from "../src/public-host";
import { generateVapidKeys, type VapidKeys } from "../src/web-push";

/**
 * The sender of the push messages, alone on a fake world: no server of push is stood up, not even
 * on the loopback, since the guard refuses the loopback before any request is made, and that is
 * the point. The keys of every subscription are made at run time by the tests: no key is ever
 * written in this file.
 */

beforeEach(() => clearPublicHostCache());

/** The payload of a test, as the route of the console builds it: the contract fixes its shape. */
function testPayload(): PushTestPayload {
  return { type: "test", title: "ThinnyTT", state: "completed", at: "2026-01-01T00:00:00.000Z" };
}

/** Answers what a name resolves to. The tests give the guard one of these. */
const PUBLIC_DNS: HostLookup = async () => [{ address: "93.184.216.34", family: 4 }];
const PRIVATE_DNS: HostLookup = async () => [{ address: "10.1.2.3", family: 4 }];

function guardWith(dns: HostLookup): (host: string) => Promise<void> {
  return (host) => assertPublicHostName(host, "the push service", dns);
}

/** A fetch that answers one status, and remembers what it was asked. */
function fetchAnswering(status: number): { fetch: PushFetcher; calls: Array<{ url: string; init: RequestInit }> } {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch: PushFetcher = async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(null, { status });
  };
  return { fetch, calls };
}

/** A fetch that never answers: the network is down, the timeout ran out. */
function fetchBroken(): { fetch: PushFetcher; calls: Array<{ url: string; init: RequestInit }> } {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch: PushFetcher = async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    throw new Error("the network is down");
  };
  return { fetch, calls };
}

/** A store of keys that counts its writes. */
function countingKeyStore(initial: VapidKeys | null = null): { store: VapidKeyStore; saves: VapidKeys[] } {
  let keys = initial;
  const saves: VapidKeys[] = [];
  return {
    saves,
    store: {
      async load() {
        return keys;
      },
      async save(stored) {
        saves.push(stored);
        keys = stored;
      },
    },
  };
}

/** A store that holds a pair already made at run time. */
function storeWith(keys: VapidKeys): VapidKeyStore {
  return countingKeyStore(keys).store;
}

/** The keys of a subscription, as the browser of a phone would give them, made on the spot. */
async function subscriptionKeys(): Promise<{ p256dh: string; auth: string }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const p256dh = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url");
  const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
  return { p256dh, auth };
}

async function makeSubscription(endpoint = "https://updates.push.services.mozilla.com/send/abc123"): Promise<PushSubscriptionForDelivery> {
  const keys = await subscriptionKeys();
  return { id: "sub-1", endpoint, ...keys };
}

/** What the notifier is told to forget and to stamp. */
function recordingStore(): PushSubscriptionStore & { forgotten: string[]; marks: Array<{ id: string; success: boolean }> } {
  const forgotten: string[] = [];
  const marks: Array<{ id: string; success: boolean }> = [];
  return {
    forgotten,
    marks,
    forget(id: string) {
      forgotten.push(id);
    },
    mark(id: string, success: boolean) {
      marks.push({ id, success });
    },
  };
}

describe("PushNotifier.deliver", () => {
  test("seals, posts with the headers of a push request, and answers sent", async () => {
    const keys = await generateVapidKeys();
    const { fetch, calls } = fetchAnswering(201);
    const store = recordingStore();
    const notifier = new PushNotifier({
      keys: storeWith(keys),
      fetchFn: fetch,
      guard: guardWith(PUBLIC_DNS),
      subscriptions: store,
    });
    const subscription = await makeSubscription();
    const payload = pushPayloadBytes(testPayload());

    expect((await notifier.deliver(subscription, payload)).result).toBe("sent");
    expect(calls.length).toBe(1);
    expect(calls[0]?.url).toBe(subscription.endpoint);
    const headers = new Headers(calls[0]?.init.headers as Record<string, string>);
    expect(headers.get("TTL")).toBe("60");
    expect(headers.get("Content-Encoding")).toBe("aes128gcm");
    expect(headers.get("Content-Type")).toBe("application/octet-stream");
    const authorization = headers.get("Authorization") ?? "";
    expect(authorization.startsWith("vapid t=")).toBe(true);
    expect(authorization).toContain(", k=");
    const body = calls[0]?.init.body as Uint8Array;
    // The header of an aes128gcm record: a salt of 16 bytes, the record size, the length and the
    // ephemeral public key of the sender, 86 bytes before the first sealed byte.
    expect(body.length).toBeGreaterThan(86);
    expect(store.marks).toEqual([{ id: "sub-1", success: true }]);
    expect(store.forgotten).toEqual([]);
  });

  test("refuses an endpoint on the loopback before any fetch", async () => {
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(PUBLIC_DNS) });
    const subscription = await makeSubscription("https://127.0.0.1:2299/send/abc");
    expect((await notifier.deliver(subscription, pushPayloadBytes(testPayload()))).result).toBe("refused");
    expect(calls.length).toBe(0);
  });

  test("refuses a private name before the guard resolves it: the list stands first", async () => {
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(PRIVATE_DNS) });
    const subscription = await makeSubscription("https://intranet.example.net/send/abc");
    const outcome = await notifier.deliver(subscription, pushPayloadBytes(testPayload()));
    expect(outcome.result).toBe("refused");
    expect(outcome.reason).toBe("not_a_push_service");
    expect(calls.length).toBe(0);
  });

  test("refuses a literal loopback, an IPv6 loopback and credentials in the endpoint", async () => {
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(PUBLIC_DNS) });
    for (const endpoint of [
      "https://127.0.0.1/send/abc",
      "https://[::1]/send/abc",
      "https://user:secret@push.example.com/send/abc",
      "https://push.example.com@169.254.169.254/send/abc",
    ]) {
      const subscription = await makeSubscription(endpoint);
      expect((await notifier.deliver(subscription, pushPayloadBytes(testPayload()))).result).toBe("refused");
    }
    expect(calls.length).toBe(0);
  });

  test("refuses a port below 1024 that is not 443, and an endpoint that is not https", async () => {
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(PUBLIC_DNS) });
    for (const endpoint of [
      "https://push.example.com:80/send/abc",
      "https://push.example.com:22/send/abc",
      "http://push.example.com/send/abc",
    ]) {
      const subscription = await makeSubscription(endpoint);
      expect((await notifier.deliver(subscription, pushPayloadBytes(testPayload()))).result).toBe("refused");
    }
    expect(calls.length).toBe(0);
  });

  test("lets a port above 1023 through, and sends on it", async () => {
    const keys = await generateVapidKeys();
    const { fetch, calls } = fetchAnswering(200);
    const notifier = new PushNotifier({
      keys: storeWith(keys),
      fetchFn: fetch,
      guard: guardWith(PUBLIC_DNS),
    });
    const subscription = await makeSubscription("https://updates.push.services.mozilla.com:8443/send/abc");
    expect((await notifier.deliver(subscription, pushPayloadBytes(testPayload()))).result).toBe("sent");
    expect(calls.length).toBe(1);
    expect(calls[0]?.url).toBe("https://updates.push.services.mozilla.com:8443/send/abc");
  });

  test("refuses a name of the local machine, written short or long", async () => {
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(PUBLIC_DNS) });
    const machine = hostname().toLowerCase();
    const short = machine.replace(/\.local\.?$/, "");
    for (const host of new Set([machine, `${short}.local`, short])) {
      const subscription = await makeSubscription(`https://${host}/send/abc`);
      expect((await notifier.deliver(subscription, pushPayloadBytes(testPayload()))).result).toBe("refused");
    }
    expect(calls.length).toBe(0);
  });

  test("forgets at once a subscription the service threw away, on 404 and on 410", async () => {
    const keys = await generateVapidKeys();
    for (const status of [404, 410]) {
      clearPublicHostCache();
      const { fetch } = fetchAnswering(status);
      const store = recordingStore();
      const notifier = new PushNotifier({
        keys: storeWith(keys),
        fetchFn: fetch,
        guard: guardWith(PUBLIC_DNS),
        subscriptions: store,
      });
      const subscription = await makeSubscription();
      expect((await notifier.deliver(subscription, pushPayloadBytes(testPayload()))).result).toBe("gone");
      expect(store.forgotten).toEqual(["sub-1"]);
    }
  });

  test("keeps a subscription the service holds back, and marks the failure", async () => {
    const keys = await generateVapidKeys();
    const { fetch, calls } = fetchAnswering(429);
    const store = recordingStore();
    const notifier = new PushNotifier({
      keys: storeWith(keys),
      fetchFn: fetch,
      guard: guardWith(PUBLIC_DNS),
      subscriptions: store,
    });
    const subscription = await makeSubscription();
    expect((await notifier.deliver(subscription, pushPayloadBytes(testPayload()))).result).toBe("limited");
    expect(calls.length).toBe(1);
    expect(store.forgotten).toEqual([]);
    expect(store.marks).toEqual([{ id: "sub-1", success: false }]);
  });

  test("a redirect is an ending of its own: the fetch is told redirect manual, and nothing follows", async () => {
    const keys = await generateVapidKeys();
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetch: PushFetcher = async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      // A 3xx that would land on a host of the service's choosing, if the client followed it.
      return new Response(null, { status: 302, headers: { Location: "https://elsewhere.example.net/landing" } });
    };
    const store = recordingStore();
    const notifier = new PushNotifier({
      keys: storeWith(keys),
      fetchFn: fetch,
      guard: guardWith(PUBLIC_DNS),
      subscriptions: store,
    });
    const outcome = await notifier.deliver(await makeSubscription(), pushPayloadBytes(testPayload()));
    expect(outcome.result).toBe("failed");
    expect(outcome.reason).toBe("service_status");
    expect(outcome.status).toBe(302);
    // One call only: the landing URL of the answer was never asked.
    expect(calls.length).toBe(1);
    expect(calls[0]?.init.redirect).toBe("manual");
    expect(store.forgotten).toEqual([]);
    expect(store.marks).toEqual([{ id: "sub-1", success: false }]);
  });

  test("answers failed on a status the service refuses, and on a network that fails", async () => {
    const keys = await generateVapidKeys();
    const refused = fetchAnswering(500);
    const store = recordingStore();
    const notifier = new PushNotifier({
      keys: storeWith(keys),
      fetchFn: refused.fetch,
      guard: guardWith(PUBLIC_DNS),
      subscriptions: store,
    });
    expect((await notifier.deliver(await makeSubscription(), pushPayloadBytes(testPayload()))).result).toBe("failed");
    expect(store.forgotten).toEqual([]);

    const broken = fetchBroken();
    const store2 = recordingStore();
    const notifier2 = new PushNotifier({
      keys: storeWith(keys),
      fetchFn: broken.fetch,
      guard: guardWith(PUBLIC_DNS),
      subscriptions: store2,
    });
    expect((await notifier2.deliver(await makeSubscription(), pushPayloadBytes(testPayload()))).result).toBe("failed");
    expect(broken.calls.length).toBe(1);
    expect(store2.marks).toEqual([{ id: "sub-1", success: false }]);
  });

  test("answers failed when no pair of VAPID keys is there, and posts nothing", async () => {
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(PUBLIC_DNS) });
    expect((await notifier.deliver(await makeSubscription(), pushPayloadBytes(testPayload()))).result).toBe("failed");
    expect(calls.length).toBe(0);
  });
});

describe("the keys of VAPID", () => {
  test("are made once and kept when the setting is on", async () => {
    const counting = countingKeyStore();
    const notifier = new PushNotifier({ keys: counting.store, guard: guardWith(PUBLIC_DNS) });
    const first = await notifier.ensureKeys(true);
    const second = await notifier.ensureKeys(true);
    expect(first).not.toBeNull();
    expect(second?.publicKey).toBe(first?.publicKey);
    expect(second?.privateKey).toBe(first?.privateKey);
    expect(counting.saves.length).toBe(1);
    // A third start of the daemon reads the pair it kept, and writes nothing.
    const reading = new PushNotifier({ keys: counting.store, guard: guardWith(PUBLIC_DNS) });
    const again = await reading.ensureKeys(true);
    expect(again?.publicKey).toBe(first?.publicKey);
    expect(counting.saves.length).toBe(1);
  });

  test("are never made while the setting is off", async () => {
    const counting = countingKeyStore();
    const notifier = new PushNotifier({ keys: counting.store, guard: guardWith(PUBLIC_DNS) });
    expect(await notifier.ensureKeys(false)).toBeNull();
    expect(counting.saves.length).toBe(0);
  });

  test("a pair made once fits the shape the browser subscribes with", async () => {
    const counting = countingKeyStore();
    const notifier = new PushNotifier({ keys: counting.store, guard: guardWith(PUBLIC_DNS) });
    const keys = await notifier.ensureKeys(true);
    const publicBytes = Buffer.from(keys!.publicKey, "base64url");
    expect(publicBytes.length).toBe(65);
    expect(publicBytes[0]).toBe(0x04);
    expect(Buffer.from(keys!.privateKey, "base64url").length).toBe(32);
  });
});

describe("the table of push subscriptions", () => {
  test("the same endpoint written again replaces the line, and its dates", () => {
    const db = new ThinnyDatabase(":memory:");
    const device = db.createRemoteDevice({ name: "Phone", tokenHash: "hash-1", createdAt: "2026-01-01T00:00:00.000Z" });
    const keys = subscriptionKeysSync();
    const first = db.keepPushSubscription({ deviceId: device.id, endpoint: "https://push.example.com/a", ...keys, createdAt: "2026-01-01T00:00:00.000Z" });
    db.markPushSubscription(first.id, true, "2026-01-01T00:01:00.000Z");
    const second = db.keepPushSubscription({ deviceId: device.id, endpoint: "https://push.example.com/a", ...keys, createdAt: "2026-01-02T00:00:00.000Z" });
    expect(db.listPushSubscriptions().length).toBe(1);
    expect(second.id).toBe(first.id);
    expect(second.created_at).toBe("2026-01-02T00:00:00.000Z");
    expect(second.last_success_at).toBeNull();
    expect(db.markPushSubscription(second.id, false, "2026-01-03T00:00:00.000Z")).toBe(true);
    expect(db.listPushSubscriptions()[0]?.last_failure_at).toBe("2026-01-03T00:00:00.000Z");
    db.close();
  });

  test("a phone of another endpoint adds a line, and forgetting takes one", () => {
    const db = new ThinnyDatabase(":memory:");
    const device = db.createRemoteDevice({ name: "Phone", tokenHash: "hash-1", createdAt: "2026-01-01T00:00:00.000Z" });
    const keys = subscriptionKeysSync();
    db.keepPushSubscription({ deviceId: device.id, endpoint: "https://push.example.com/a", ...keys, createdAt: "2026-01-01T00:00:00.000Z" });
    db.keepPushSubscription({ deviceId: device.id, endpoint: "https://push.example.com/b", ...keys, createdAt: "2026-01-01T00:00:00.000Z" });
    expect(db.listPushSubscriptions().length).toBe(2);
    expect(db.listPushSubscriptionsOfDevice(device.id).length).toBe(2);
    const id = db.listPushSubscriptions()[0]!.id;
    expect(db.forgetPushSubscription(id)).toBe(true);
    expect(db.forgetPushSubscription(id)).toBe(false);
    expect(db.forgetPushSubscriptionsOfDevice(device.id)).toBe(1);
    expect(db.forgetAllPushSubscriptions()).toBe(0);
    db.close();
  });

  test("revoking a phone forgets its subscriptions", () => {
    const db = new ThinnyDatabase(":memory:");
    const device = db.createRemoteDevice({ name: "Phone", tokenHash: "hash-1", createdAt: "2026-01-01T00:00:00.000Z" });
    const keys = subscriptionKeysSync();
    db.keepPushSubscription({ deviceId: device.id, endpoint: "https://push.example.com/a", ...keys, createdAt: "2026-01-01T00:00:00.000Z" });
    expect(db.revokeRemoteDevice(device.id, "2026-01-04T00:00:00.000Z")).toBe(true);
    expect(db.listPushSubscriptions()).toEqual([]);
    db.close();
  });
});

/** The keys of a subscription made on the spot, without waiting: the shape alone is what the rows test. */
function subscriptionKeysSync(): { p256dh: string; auth: string } {
  // A fixed 65-byte point and a 16-byte secret are built as bytes, then encoded: no key of a real
  // browser is pasted here, the round trip is tested in web-push.test.ts with real keys.
  const point = new Uint8Array(65);
  point[0] = 0x04;
  const p256dh = Buffer.from(point).toString("base64url");
  const auth = Buffer.from(new Uint8Array(16).fill(7)).toString("base64url");
  return { p256dh, auth };
}

describe("the list of the push services", () => {
  /** A resolver that answers the same records, and counts how many times it was asked. */
  function countingResolver(records: Array<{ address: string; family: number }>): HostLookup & { asked: () => number } {
    let asked = 0;
    const lookup = async (): Promise<Array<{ address: string; family: number }>> => {
      asked += 1;
      return records;
    };
    return Object.assign(lookup, { asked: () => asked });
  }

  test("each listed host passes to the guard, and the send goes out", async () => {
    const keys = await generateVapidKeys();
    for (const host of [
      "fcm.googleapis.com",
      "web.push.apple.com",
      "updates.push.services.mozilla.com",
      "push.services.mozilla.com",
      "db3.notify.windows.com",
      "notify.windows.com",
    ]) {
      clearPublicHostCache();
      const { fetch, calls } = fetchAnswering(201);
      const notifier = new PushNotifier({
        keys: storeWith(keys),
        fetchFn: fetch,
        guard: guardWith(PUBLIC_DNS),
      });
      const subscription = await makeSubscription(`https://${host}/send/abc`);
      expect((await notifier.deliver(subscription, pushPayloadBytes(testPayload()))).result).toBe("sent");
      expect(calls.length).toBe(1);
    }
  });

  test("a host that is not one of the push services is refused before any resolution", async () => {
    const dns = countingResolver([{ address: "93.184.216.34", family: 4 }]);
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(dns) });
    const subscription = await makeSubscription("https://push.example.com/send/abc");
    const outcome = await notifier.deliver(subscription, pushPayloadBytes(testPayload()));
    expect(outcome.result).toBe("refused");
    expect(outcome.reason).toBe("not_a_push_service");
    expect(dns.asked()).toBe(0);
    expect(calls.length).toBe(0);
  });

  test("the shapes that imitate a listed host are refused, on the label boundary", async () => {
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(PUBLIC_DNS) });
    for (const host of [
      "evilpush.services.mozilla.com",
      "web.push.apple.com.evil.test",
      "fcm.googleapis.com.evil.test",
      ".push.services.mozilla.com",
      ".notify.windows.com",
    ]) {
      const subscription = await makeSubscription(`https://${host}/send/abc`);
      const outcome = await notifier.deliver(subscription, pushPayloadBytes(testPayload()));
      expect(outcome.result).toBe("refused");
      expect(outcome.reason).toBe("not_a_push_service");
    }
    expect(calls.length).toBe(0);
  });

  test("a listed name that resolves to a private address is refused by the guard, and nothing is posted", async () => {
    const dns = countingResolver([{ address: "10.1.2.3", family: 4 }]);
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: memoryVapidKeyStore(), fetchFn: fetch, guard: guardWith(dns) });
    const subscription = await makeSubscription("https://updates.push.services.mozilla.com/send/abc");
    const outcome = await notifier.deliver(subscription, pushPayloadBytes(testPayload()));
    expect(outcome.result).toBe("refused");
    expect(outcome.reason).toContain("private");
    expect(dns.asked()).toBe(1);
    expect(calls.length).toBe(0);
  });

  test("the matching of the list holds on a label boundary", () => {
    for (const host of [
      "fcm.googleapis.com",
      "web.push.apple.com",
      "updates.push.services.mozilla.com",
      "push.services.mozilla.com",
      "x.push.services.mozilla.com",
      "notify.windows.com",
      "db3.notify.windows.com",
    ]) {
      expect(isPushServiceHost(host)).toBe(true);
    }
    for (const host of [
      "evilpush.services.mozilla.com",
      "web.push.apple.com.evil.test",
      "fcm.googleapis.com.evil.test",
      "push.example.com",
      "mozilla.com",
      "push.services.mozilla.com.evil.test",
      // A name whose first label is empty: a dotted spelling of a listed entry is not a host.
      ".push.services.mozilla.com",
      ".notify.windows.com",
      "",
    ]) {
      expect(isPushServiceHost(host)).toBe(false);
    }
  });
});

describe("the keys a send reads", () => {
  test("a store that rejects does not make deliver throw", async () => {
    const { fetch, calls } = fetchAnswering(201);
    const breaking: VapidKeyStore = {
      load: async () => {
        throw new Error("the store is locked");
      },
      save: async () => undefined,
    };
    const notifier = new PushNotifier({ keys: breaking, fetchFn: fetch, guard: guardWith(PUBLIC_DNS) });
    const outcome = await notifier.deliver(await makeSubscription(), pushPayloadBytes(testPayload()));
    expect(outcome.result).toBe("failed");
    expect(outcome.reason).toBe("keys_unreadable");
    expect(calls.length).toBe(0);
  });

  test("a send never makes a pair of keys: it answers no_vapid_keys and writes nothing", async () => {
    const counting = countingKeyStore();
    const { fetch, calls } = fetchAnswering(201);
    const notifier = new PushNotifier({ keys: counting.store, fetchFn: fetch, guard: guardWith(PUBLIC_DNS) });
    const outcome = await notifier.deliver(await makeSubscription(), pushPayloadBytes(testPayload()));
    expect(outcome.result).toBe("failed");
    expect(outcome.reason).toBe("no_vapid_keys");
    expect(counting.saves.length).toBe(0);
    expect(calls.length).toBe(0);
  });
});
