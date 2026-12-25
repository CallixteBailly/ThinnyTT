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
 * the permission), then the daemon (push on or off), then the worker of this page (subscribed or
 * not). A page that is not secure answers before anything is asked: a browser refuses the push
 * there, whatever the daemon and the phone would say.
 */
export async function pushState(baseUrl?: string, token?: string): Promise<PushState> {
  const caps = capabilities();
  if (!caps.supported) return "unsupported";
  if (!caps.secure) return "insecure";
  if (caps.permission === "denied") return "denied";
  const publicKey = await pushPublicKey(baseUrl, token);
  if (!publicKey) return "off";
  const subscription = await browserSubscription();
  return subscription ? "on" : "off_for_the_phone";
}

/**
 * Subscribes this phone: the permission is asked, the browser takes a subscription for the key of
 * the daemon, and what the browser gave goes to the daemon under the token of the phone. Answers
 * the state the row shows: `denied` when the permission was refused, `off` when the daemon keeps
 * push off (409), `on` once the subscription is kept. Anything else raises: the caller says the
 * daemon did not answer.
 */
export async function subscribeToPush(baseUrl: string, token: string, publicKey: string): Promise<PushState> {
  const caps = capabilities();
  if (!caps.supported) return "unsupported";
  if (!caps.secure) return "insecure";
  const permission = await window.Notification.requestPermission();
  if (permission !== "granted") return "denied";
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  const response = await fetch(routeUrl(baseUrl, "/api/push/subscribe"), {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify(subscription.toJSON()),
  });
  if (response.status === 409) return "off";
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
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
