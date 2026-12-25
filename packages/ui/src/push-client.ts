/**
 * The client of the push messages, on the side of the phone.
 *
 * The three questions the row Notifications of the phone asks: where does the phone stand
 * (`pushState`, among six states), how does it subscribe (`subscribeToPush`: the permission, the
 * subscription of the browser, then the daemon that keeps it under the token of the phone), and
 * how does it stop (`unsubscribeFromPush`: the daemon first, then the browser). The worker itself
 * is registered by the layout of the phone alone, on a secure page alone, through
 * `registerPushWorker`; the console of the Mac never calls it.
 *
 * The base and the token are read from the page when the caller gives none: the console of a
 * phone is served by the second ear of the daemon, so its own origin is the base, and the token
 * of the paired phone lives in the local storage under the key the page of pairing wrote.
 */

/** The states the row Notifications draws: why the notifications do not arrive, or that they do. */
export type PushState =
  | "unsupported"
  | "insecure"
  | "denied"
  | "off"
  | "off_for_the_phone"
  | "on";

/** Which side of the subscription failed: the browser refused, or the daemon did not take it. */
export type PushSubscribeSide = "browser" | "daemon" | "network";

/**
 * The failure a subscription can meet, said apart: the side that failed, so the row names the
 * browser (a private window, a worker that never came) instead of blaming the daemon.
 */
export class PushSubscribeError extends Error {
  readonly side: PushSubscribeSide;

  constructor(side: PushSubscribeSide, message: string) {
    super(message);
    this.name = "PushSubscribeError";
    this.side = side;
  }
}

/**
 * How long the phone waits for the browser to answer one step of the subscription (the
 * permission, the worker, the subscription itself): a browser that never settles must not leave
 * the row busy for good. Handed in by the tests, so a bound is proven without waiting for it.
 */
export const PUSH_BROWSER_TIMEOUT_MS = 20_000;

/** The worker this client serves, at the root of the console: its scope then covers every page. */
export const PUSH_WORKER_URL = "/sw.js";

/** Where a paired phone keeps the token the daemon gave it (the page of pairing wrote it). */
const DEVICE_TOKEN_STORAGE_KEY = "thinnytt_device_token";

/** The first ear of the daemon, when the page holds no address of its own (the native shell). */
const LOOPBACK_BASE = "http://127.0.0.1:47321";

/** The origin the calls go to: the page the phone reads, or the first ear in the native shell. */
export function pushBase(): string {
  const location = typeof window !== "undefined" ? window.location : null;
  if (location && (location.protocol === "http:" || location.protocol === "https:")) {
    return window.location.origin;
  }
  return LOOPBACK_BASE;
}

/** The token of the paired phone, read from the local storage of its browser. */
export function pushToken(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage?.getItem(DEVICE_TOKEN_STORAGE_KEY) ?? "";
  } catch {
    // A storage refused: the phone may be known all the same, and the route will say no.
    return "";
  }
}

/** What the page says it can do: the three doors a push needs, and the permission already given. */
function capabilities(): { supported: boolean; secure: boolean; permission: NotificationPermission } {
  const win = typeof window !== "undefined" ? window : null;
  const supported =
    !!win &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in win &&
    "Notification" in win;
  const secure = !!win && win.isSecureContext === true;
  const permission: NotificationPermission =
    supported && win && win.Notification ? win.Notification.permission : "default";
  return { supported, secure, permission };
}

function authHeaders(token: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function routeUrl(base: string, path: string): string {
  return new URL(path, base).toString();
}

/**
 * One wait on the browser, bounded: a promise that never settles is cut at `ms` and reads as a
 * refusal of the browser. Any other throw of the wait is said as one too: whatever the browser
 * answered, the side it failed on is the browser.
 */
function browserBound<T>(wait: Promise<T>, what: string, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PushSubscribeError("browser", `${what} did not answer within ${ms} ms`)), ms);
  });
  // A failure after the cut must not stand as an unhandled rejection: it is already said.
  wait.catch(() => undefined);
  return Promise.race([wait, cut])
    .catch((err: unknown) => {
      if (err instanceof PushSubscribeError) throw err;
      throw new PushSubscribeError("browser", `${what}: ${err instanceof Error ? err.message : String(err)}`);
    })
    .finally(() => clearTimeout(timer));
}

/** The subscription the browser of this phone holds, or null when it holds none. */
async function browserSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

/**
 * The public key of VAPID the daemon serves, or null while push is off. A daemon that does not
 * answer raises the error: the caller says the daemon did not answer, it does not guess a state.
 */
export async function pushPublicKey(baseUrl?: string, token?: string): Promise<string | null> {
  const base = baseUrl ?? pushBase();
  const bearer = token ?? pushToken();
  const response = await fetch(routeUrl(base, "/api/push/public-key"), { headers: authHeaders(bearer) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = (await response.json()) as { publicKey?: unknown };
  return typeof body.publicKey === "string" && body.publicKey.length > 0 ? body.publicKey : null;
}

/**
 * Where the phone stands, in one word. The cheap answers come first (the browser, the address,
 * the permission), then the daemon (push on or off), then the subscription, read on both sides:
 * `on` only when the browser holds one AND the daemon holds one for this phone. A browser that
 * kept a subscription the daemon lost (the setting went off and on on the Mac, a removal from
 * it) reads as not subscribed, and the row offers to subscribe again. A daemon that does not
 * answer raises: the caller says the daemon did not answer, it does not guess a state.
 */
export async function pushState(baseUrl?: string, token?: string): Promise<PushState> {
  const caps = capabilities();
  if (!caps.supported) return "unsupported";
  if (!caps.secure) return "insecure";
  if (caps.permission === "denied") return "denied";
  const publicKey = await pushPublicKey(baseUrl, token);
  if (!publicKey) return "off";
  const subscription = await browserSubscription();
  if (!subscription) return "off_for_the_phone";
  const base = baseUrl ?? pushBase();
  const bearer = token ?? pushToken();
  const response = await fetch(routeUrl(base, "/api/push/subscribe"), { headers: authHeaders(bearer) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = (await response.json()) as { subscribed?: unknown };
  return body.subscribed === true ? "on" : "off_for_the_phone";
}

/**
 * Subscribes this phone: the permission is asked, the browser takes a subscription for the key of
 * the daemon, and what the browser gave goes to the daemon under the token of the phone. A
 * subscription the browser already held is let go first, and a fresh one is taken with the key
 * the daemon serves now (the key may have changed since): a browser must not keep a subscription
 * the daemon never stored. Answers the state the row shows: `denied` when the permission was
 * refused, `off` when the daemon keeps push off (409, and the fresh subscription is let go, so
 * both sides agree), `on` once the daemon kept it. Every wait on the browser is bounded (twenty
 * seconds); a failure raises `PushSubscribeError` and says which side failed: `browser` (the
 * permission beyond a plain refusal, the worker, the subscription), `daemon` (an answer that is
 * not ok), `network` (the call could not leave).
 */
export async function subscribeToPush(
  baseUrl: string,
  token: string,
  publicKey: string,
  browserTimeoutMs: number = PUSH_BROWSER_TIMEOUT_MS,
): Promise<PushState> {
  const caps = capabilities();
  if (!caps.supported) return "unsupported";
  if (!caps.secure) return "insecure";
  const permission = await browserBound(window.Notification.requestPermission(), "the permission", browserTimeoutMs);
  if (permission !== "granted") return "denied";
  const held = await browserBound(browserSubscription(), "the subscription the browser held", browserTimeoutMs);
  if (held) await browserBound(held.unsubscribe(), "the subscription the browser held", browserTimeoutMs);
  const registration = await browserBound(navigator.serviceWorker.ready, "the worker", browserTimeoutMs);
  const subscription = await browserBound(
    registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    }),
    "the subscription",
    browserTimeoutMs,
  );
  let response: Response;
  try {
    response = await fetch(routeUrl(baseUrl, "/api/push/subscribe"), {
      method: "POST",
      headers: { ...authHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify(subscription.toJSON()),
    });
  } catch (err) {
    throw new PushSubscribeError("network", `the subscription could not be sent: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (response.status === 409) {
    // Push went off on the Mac between the read of the key and this post: the subscription the
    // browser just took would hang there with no row in the daemon. It is let go, so the phone
    // holds nothing the daemon never stored. That letting go is a best effort: a browser that
    // refuses it does not hide the answer, which is `off`; what it kept is read as not
    // subscribed the next time the setting is on.
    await browserBound(subscription.unsubscribe(), "the fresh subscription", browserTimeoutMs).catch(() => undefined);
    return "off";
  }
  if (!response.ok) throw new PushSubscribeError("daemon", `the daemon refused the subscription: HTTP ${response.status}`);
  return "on";
}

/**
 * Unsubscribes this phone. The daemon is told first: a phone that lost its worker (a permission
 * reset, a browser that cleared its data) must still be forgotten there. The browser is emptied
 * once the daemon agreed; a phone that held no subscription in its browser forgets nothing there
 * and the route alone is called.
 */
export async function unsubscribeFromPush(baseUrl?: string, token?: string): Promise<void> {
  const base = baseUrl ?? pushBase();
  const bearer = token ?? pushToken();
  await fetch(routeUrl(base, "/api/push/subscribe"), {
    method: "DELETE",
    headers: authHeaders(bearer),
  });
  const subscription = await browserSubscription();
  await subscription?.unsubscribe();
}

/**
 * Registers the worker of the push messages. Called by the layout of the phone alone, and it
 * asks the two things itself: a secure page (a browser refuses a worker and a push elsewhere)
 * and a window that holds a worker at all. A refusal of the browser is swallowed: the row
 * Notifications says the state the phone sees, it does not raise on the console.
 */
export function registerPushWorker(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (typeof window === "undefined" || window.isSecureContext !== true) return;
  void navigator.serviceWorker.register(PUSH_WORKER_URL).catch(() => {
    // Nothing to do here: pushState() says what the phone really holds.
  });
}
