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
 * answers one outcome, the word of `PushDeliveryResult` and the reason when it did not go, and
 * what it says of a failure names the host alone, never a key and never the full endpoint (the
 * path of the endpoint holds the device of the subscription, and the log has no reason to keep
 * it).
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
 * The hosts of the push services the browsers hand out: the only endpoints a subscription may
 * carry. This is the first wall, before the guard of the public address (the second one): a host
 * not named here is refused before any name server is asked, with the reason
 * `not_a_push_service`, so no resolution of the daemon ever depends on a name a subscription
 * could plant. What the list buys is that the caller no longer chooses the name; it does not
 * close the window of a name that changes its address, since the pass of the guard may be up to
 * a minute old when the client connects, and the client resolves the name again at connect: a
 * provider name that flips its address in that gap is still followed to the new address.
 *
 * An entry that starts with a dot means "this name and every name under it, on a label boundary":
 * `updates.push.services.mozilla.com` passes, `evilpush.services.mozilla.com` does not, and
 * `web.push.apple.com.evil.test` does not either.
 *
 * To extend it: one line, with the engines the host serves written beside it, and one row in the
 * test that reads "each listed host passes to the guard".
 */
const PUSH_SERVICE_HOSTS: readonly string[] = [
  "fcm.googleapis.com",         // Chrome, Android, Samsung Internet, Brave, Opera
  "web.push.apple.com",         // Safari, iOS 16.4 and later, macOS
  ".push.services.mozilla.com", // Firefox: updates.push.services.mozilla.com and every name under push.services.mozilla.com
  ".notify.windows.com",        // Edge: notify.windows.com and every name under it
];

/** Whether the host of an endpoint is one of the push services of the browsers. */
export function isPushServiceHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  // A name whose first label is empty (a dotted spelling of a listed entry, ".push.services...")
  // is no host of a service: a dot entry would else match it as a suffix of itself.
  if (name.startsWith(".")) return false;
  return PUSH_SERVICE_HOSTS.some((entry) =>
    entry.startsWith(".") ? name === entry.slice(1) || name.endsWith(entry) : name === entry,
  );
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
 * What one send answered: the word among the five of `PushDeliveryResult`, and, when the send did
 * not go as hoped, why. The reason is a short token of this module ("not_a_push_service",
 * "no_vapid_keys") or, when the guard refused the host, the sentence of the guard itself. It
 * holds no secret: the host of the endpoint, a status, the word of the refusal.
 */
export interface PushDeliveryOutcome {
  result: PushDeliveryResult;
  reason?: string;
  /** The status the push service answered, when one was read. */
  status?: number;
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
   * and its host; a host that is not one of the push services is refused before any name server
   * is asked; the guard then resolves the host and refuses it before anything is posted. One call
   * answers one outcome, word and reason, and never throws: the caller keeps working whatever the
   * service said.
   */
  async deliver(subscription: PushSubscriptionForDelivery, payload: Uint8Array): Promise<PushDeliveryOutcome> {
    const at = new Date(this.now()).toISOString();
    const refused = (reason: string): PushDeliveryOutcome => {
      console.error(`[push] send refused (${hostOf(subscription.endpoint)}): ${reason}`);
      return { result: "refused", reason };
    };

    let url: URL;
    try {
      url = new URL(subscription.endpoint);
    } catch {
      return refused("endpoint_not_a_url");
    }
    if (url.protocol !== "https:") return refused("endpoint_not_https");
    if (url.search !== "") return refused("endpoint_has_query");
    if (url.username !== "" || url.password !== "") return refused("endpoint_has_credentials");
    const port = url.port === "" ? 443 : Number(url.port);
    if (!Number.isInteger(port) || port < 0 || (port < 1024 && port !== 443)) {
      return refused("endpoint_bad_port");
    }
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    // A name of this machine, written short or long, would call the daemon itself.
    const machine = hostname().toLowerCase().replace(/\.local\.?$/, "");
    if (host === machine || host === `${machine}.local`) {
      return refused("host_is_this_machine");
    }
    // The first wall, before any name server is asked: a subscription may only carry the endpoint
    // of a push service, so the caller no longer chooses the name. The second wall, the guard of
    // the public address, stands behind it; it does not pin the address the socket uses, and the
    // client resolves again at connect, so a provider name that flips its address between the
    // pass and the connect still lands the send on its new address.
    if (!isPushServiceHost(host)) {
      return refused("not_a_push_service");
    }
    try {
      await this.guard(host);
    } catch (err) {
      return refused(err instanceof Error ? err.message : String(err));
    }

    let keys: VapidKeys | null = null;
    try {
      keys = await this.ensureKeys(false);
    } catch (err) {
      this.mark(subscription.id, false, at);
      console.error(
        `[push] send failed (${host}): the keys of VAPID could not be read: ${err instanceof Error ? err.message : String(err)}`,
      );
      return { result: "failed", reason: "keys_unreadable" };
    }
    if (!keys) {
      console.error(`[push] send skipped (${host}): the keys of VAPID are not there`);
      return { result: "failed", reason: "no_vapid_keys" };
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
      return { result: "failed", reason: "payload_not_sealed" };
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
        // A 3xx is never followed: following one would connect to an address of the answer's
        // choosing, a host neither the list nor the guard judged. With "manual" the client hands
        // the status back, and it ends below like any other status the service refused.
        redirect: "manual",
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
      // The status is all the notifier reads: the body of a push service says nothing the base
      // needs, and reading none of it lets the connection close at once.
      void response.body?.cancel();
      if (response.ok) {
        this.mark(subscription.id, true, at);
        return { result: "sent" };
      }
      if (response.status === 404 || response.status === 410) {
        // The browser of the phone threw the subscription away: the line is dead, forget it.
        this.forget(subscription.id);
        console.error(`[push] subscription gone (${host}), forgotten`);
        return { result: "gone", status: response.status };
      }
      this.mark(subscription.id, false, at);
      if (response.status === 429) {
        console.error(`[push] service holds the sends back (${host})`);
        return { result: "limited", status: response.status };
      }
      console.error(`[push] send failed (${host}): status ${response.status}`);
      return { result: "failed", reason: "service_status", status: response.status };
    } catch (err) {
      this.mark(subscription.id, false, at);
      console.error(`[push] send failed (${host}): ${err instanceof Error ? err.message : String(err)}`);
      return { result: "failed", reason: "network_error" };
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

/** The JSON payload of a send, as the bytes the seal takes. An event of the daemon or any shape. */
export function pushPayloadBytes(payload: PushEventPayload | Record<string, unknown>): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new TextEncoder().encode(JSON.stringify(payload)));
}

/** The kind of a push the daemon raises itself: a turn that ended, an approval that waits, a task that failed. */
export type PushEventKind = "turn_ended" | "waiting" | "schedule_failed";

/** How the work the push is about stood when it was raised: it ended well, or it did not. */
export type PushEventState = "completed" | "error";

/** Characters of a title a push payload may carry. */
export const PUSH_TITLE_MAX = 80;

/** The title of a session or of a task, cut at the length a push payload may carry. */
export function clipPushTitle(title: string, max: number = PUSH_TITLE_MAX): string {
  return title.length > max ? title.slice(0, max) : title;
}

/**
 * What a push the daemon raises itself carries: small, and silent about the work. It holds no
 * message, no summary, no path, no project, no name of an agent: the phone shows its own words
 * for it, and taps into the session (or the task) the payload points at. `sessionId` names the
 * mother of a subagent, never the subagent.
 */
export interface PushEventPayload {
  type: PushEventKind;
  /** The session the event is about, when it is about a session. */
  sessionId?: string;
  /** The scheduled task the event is about, when it is about a task. */
  scheduleId?: string;
  /** The title of the session or of the task, cut at `PUSH_TITLE_MAX`. */
  title: string;
  state: PushEventState;
  /** The moment of the event, ISO 8601, on the clock of the daemon. */
  at: string;
}
