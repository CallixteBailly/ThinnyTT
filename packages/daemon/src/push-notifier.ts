import { hostname } from "node:os";
import type { PushDeliveryResult } from "@thinnytt/shared";
import { assertPublicHostName, type HostLookup } from "./public-host";
import { createSecretStore, type SecretStore } from "./secrets";
import { createVapidAuthorization, encryptPushPayload, generateVapidKeys, type VapidKeys } from "./web-push";

/**
 * The sender of the push messages: it holds the keys of VAPID, seals a payload for one
 * subscription and posts it to the push service of that subscription.
 *
 * The service is told where the world comes from: its fetch, its clock, its store of secrets and
 * its guard are parameters, so a test gives fakes. It never throws to its caller: one send
 * answers one of the five words of `PushDeliveryResult`, and what it says of a failure names the
 * host alone, never a key and never the full endpoint (the path of the endpoint holds the device
 * of the subscription, and the log has no reason to keep it).
 *
 * Nothing is sent while the setting is off: no key is made, no endpoint is called. A send to a
 * host the guard refuses answers "refused" and nothing leaves the machine.
 */

/** The Keychain service the pair of VAPID keys is kept under, one item per key. */
export const PUSH_SECRET_SERVICE = "thinnytt.push";
const PUSH_ACCOUNT_PUBLIC = "vapid.public";
const PUSH_ACCOUNT_PRIVATE = "vapid.private";

/**
 * The contact the push services are given in the JWT of VAPID (RFC 8292, section 5). It is not a
 * credential and opens nothing: a service logs it, nothing more.
 */
const PUSH_VAPID_SUBJECT = "mailto:push@thinnytt.local";

/** How long the daemon waits for a push service before it gives up on one send. */
const PUSH_TIMEOUT_MS = 10_000;
/** The life the push service is asked to give the message: one minute, a test or an event. */
const PUSH_TTL_SECONDS = "60";
/** The life of the JWT of VAPID: 12 hours, half of what RFC 8292 allows at most. */
const VAPID_EXPIRY_SECONDS = 43_200;

/** The store the pair of VAPID keys lives in: the daemon reads its private key alone. */
export interface VapidKeyStore {
  /** The pair kept, or null when none was made yet. */
  load(): Promise<VapidKeys | null>;
  /** Keeps a pair for the next starts of the daemon. */
  save(keys: VapidKeys): Promise<void>;
}

/**
 * The pair in the Keychain of the machine, one item per key, service `thinnytt.push`: the secret
 * store of the daemon keeps one printable line per item, and a base64url key is one. With
 * `THINNY_SECRETS_STORE=memory`, the pair lives as long as the process.
 */
export function createVapidKeyStore(env: Record<string, string | undefined> = process.env): VapidKeyStore {
  const publicKey: SecretStore = createSecretStore(env, PUSH_SECRET_SERVICE, PUSH_ACCOUNT_PUBLIC);
  const privateKey: SecretStore = createSecretStore(env, PUSH_SECRET_SERVICE, PUSH_ACCOUNT_PRIVATE);
  return {
    async load() {
      const [pub, priv] = await Promise.all([publicKey.get(), privateKey.get()]);
      return pub && priv ? { publicKey: pub, privateKey: priv } : null;
    },
    async save(keys) {
      // The private key first: a pair half written reads as no pair at all on the next start.
      await privateKey.set(keys.privateKey);
      await publicKey.set(keys.publicKey);
    },
  };
}

/**
 * A pair kept with the process alone: a server built without a store, and every test, must never
 * read or write the Keychain of the machine.
 */
export function memoryVapidKeyStore(): VapidKeyStore {
  let keys: VapidKeys | null = null;
  return {
    async load() {
      return keys;
    },
    async save(stored) {
      keys = stored;
    },
  };
}

/** What the notifier needs of the base: when to forget a line and when to stamp it. */
export interface PushSubscriptionStore {
  /** The subscription is gone on the side of the service: forget it at once. */
  forget(id: string): void;
  /** Notes the last send that reached the service, well or badly. */
  mark(id: string, success: boolean, at: string): void;
}

/** What a subscription needs for one send: where, and the keys of the browser. */
export interface PushSubscriptionForDelivery {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * The fetch the notifier posts with. The daemon's own fetch fits it, and a test gives a plain
 * function that answers a Response of its choosing.
 */
export type PushFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** The guard of the hosts: the same one the connectors use, told apart by its label. */
export type PushHostGuard = (host: string) => Promise<void>;

export interface PushNotifierDeps {
  /** The store of the pair of VAPID keys. */
  keys: VapidKeyStore;
  /** The fetch of the sends. The daemon's own when omitted. */
  fetchFn?: PushFetcher;
  /** The clock of the dates and of the JWT. `Date.now` when omitted. */
  now?: () => number;
  /** The DNS the guard resolves with. The resolver of the machine when omitted. */
  dnsLookup?: HostLookup;
  /** The guard of the hosts. `assertPublicHostName` told apart by its label when omitted. */
  guard?: PushHostGuard;
  /** Who forgets and stamps the subscriptions. A send without one changes the base nowhere. */
  subscriptions?: PushSubscriptionStore;
}

export class PushNotifier {
  private readonly fetchFn: PushFetcher;
  private readonly now: () => number;
  private readonly guard: PushHostGuard;
  private readonly subscriptions: PushSubscriptionStore | null;
  private readonly keys: VapidKeyStore;
  /** The pair read or made during this run: the private key must be in memory to sign anyway. */
  private cachedKeys: VapidKeys | null = null;
  /** The one generation in flight, so two sends never make two pairs. */
  private makingKeys: Promise<VapidKeys | null> | null = null;

  constructor(deps: PushNotifierDeps) {
    this.keys = deps.keys;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.now = deps.now ?? Date.now;
    this.subscriptions = deps.subscriptions ?? null;
    const dnsLookup = deps.dnsLookup;
    this.guard =
      deps.guard ??
      ((host) =>
        dnsLookup
          ? assertPublicHostName(host, "the push service", dnsLookup, this.now)
          : assertPublicHostName(host, "the push service"));
  }

  /**
   * The public key the browser subscribes with, or null while push is off. A pair is made once
   * and kept when the setting is on and the store holds none; it is read alone, never made, while
   * the setting is off.
   */
  async ensureKeys(pushOn: boolean): Promise<VapidKeys | null> {
    if (this.cachedKeys) return this.cachedKeys;
    const stored = await this.keys.load();
    if (stored) {
      this.cachedKeys = stored;
      return stored;
    }
    if (!pushOn) return null;
    if (!this.makingKeys) {
      this.makingKeys = this.makeKeys();
    }
    return this.makingKeys;
  }

  /** Makes one pair and keeps it. A store that refuses the write leaves the pair for this run. */
  private async makeKeys(): Promise<VapidKeys | null> {
    try {
      const made = await generateVapidKeys();
      await this.keys.save(made);
      this.cachedKeys = made;
      return made;
    } catch (err) {
      console.error(
        `[push] the keys of VAPID could not be kept: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    } finally {
      this.makingKeys = null;
    }
  }

  /**
   * Sends one sealed payload to one subscription. The endpoint is checked on its shape, its port
   * and its host, then the guard resolves the host and refuses it before anything is posted. One
   * call answers one word, and never throws: the caller keeps working whatever the service said.
   */
  async deliver(subscription: PushSubscriptionForDelivery, payload: Uint8Array): Promise<PushDeliveryResult> {
    const at = new Date(this.now()).toISOString();
    const refused = (reason: string): PushDeliveryResult => {
      console.error(`[push] send refused (${hostOf(subscription.endpoint)}): ${reason}`);
      return "refused";
    };

    let url: URL;
    try {
      url = new URL(subscription.endpoint);
    } catch {
      return refused("the endpoint is not a URL");
    }
    if (url.protocol !== "https:") return refused(`the scheme is ${url.protocol}, https is wanted`);
    if (url.search !== "") return refused("the endpoint holds a query string");
    if (url.username !== "" || url.password !== "") return refused("the endpoint holds credentials");
    const port = url.port === "" ? 443 : Number(url.port);
    if (!Number.isInteger(port) || port < 0 || (port < 1024 && port !== 443)) {
      return refused(`the port ${url.port || ""} is not one a push service takes`);
    }
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    // A name of this machine, written short or long, would call the daemon itself.
    const machine = hostname().toLowerCase().replace(/\.local\.?$/, "");
    if (host === machine || host === `${machine}.local`) {
      return refused("the host of the endpoint is this machine");
    }
    try {
      await this.guard(host);
    } catch (err) {
      return refused(err instanceof Error ? err.message : String(err));
    }

    const keys = await this.ensureKeys(false);
    if (!keys) {
      console.error(`[push] send skipped (${host}): the keys of VAPID are not there`);
      return "failed";
    }

    let authorization: string;
    let sealed: Uint8Array;
    try {
      authorization = await createVapidAuthorization({
        endpoint: subscription.endpoint,
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
        subject: PUSH_VAPID_SUBJECT,
        exp: Math.floor(this.now() / 1000) + VAPID_EXPIRY_SECONDS,
      });
      sealed = await encryptPushPayload({
        endpoint: subscription.endpoint,
        p256dh: subscription.p256dh,
        auth: subscription.auth,
        payload,
      });
    } catch (err) {
      this.mark(subscription.id, false, at);
      console.error(`[push] send failed (${host}): ${err instanceof Error ? err.message : String(err)}`);
      return "failed";
    }

    try {
      const response = await this.fetchFn(subscription.endpoint, {
        method: "POST",
        headers: {
          TTL: PUSH_TTL_SECONDS,
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          Authorization: authorization,
        },
        body: sealed as unknown as BodyInit,
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
      // The status is all the notifier reads: the body of a push service says nothing the base
      // needs, and reading none of it lets the connection close at once.
      void response.body?.cancel();
      if (response.ok) {
        this.mark(subscription.id, true, at);
        return "sent";
      }
      if (response.status === 404 || response.status === 410) {
        // The browser of the phone threw the subscription away: the line is dead, forget it.
        this.forget(subscription.id);
        console.error(`[push] subscription gone (${host}), forgotten`);
        return "gone";
      }
      this.mark(subscription.id, false, at);
      if (response.status === 429) {
        console.error(`[push] service holds the sends back (${host})`);
        return "limited";
      }
      console.error(`[push] send failed (${host}): status ${response.status}`);
      return "failed";
    } catch (err) {
      this.mark(subscription.id, false, at);
      console.error(`[push] send failed (${host}): ${err instanceof Error ? err.message : String(err)}`);
      return "failed";
    }
  }

  private mark(id: string, success: boolean, at: string): void {
    try {
      this.subscriptions?.mark(id, success, at);
    } catch (err) {
      console.error(`[push] the send could not be noted: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private forget(id: string): void {
    try {
      this.subscriptions?.forget(id);
    } catch (err) {
      console.error(`[push] the dead subscription could not be forgotten: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** The host of an endpoint, for the log alone: the path and the query stay out of it. */
function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "unknown host";
  }
}

/** The JSON payload of a send, as the bytes the seal takes. */
export function pushPayloadBytes(payload: Record<string, unknown>): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new TextEncoder().encode(JSON.stringify(payload)));
}
