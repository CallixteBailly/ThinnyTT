import type { OpenConnectorConnectionRequestPayload } from "../../api";
import type { UiLang } from "../../i18n";
import { itr } from "../../integrationsStrings";

/**
 * The sign-in of an OpenConnector service, followed from the settings. The page of the provider
 * opens in the browser of the owner; the runtime is then asked where the request stands, until it
 * says that the account is there, that it failed, or that the page expired.
 */

/** How often the runtime is asked, how long at most, and how long one answer may take. */
export const SIGN_IN_EVERY_MS = 3000;
export const SIGN_IN_FOR_MS = 10 * 60_000;
export const SIGN_IN_READ_MS = 15_000;

/** The sign-in being followed: what started it, and when, since a page of a provider expires. */
export interface OpenConnectorWaiting {
  service: string;
  name: string;
  requestId: string;
  startedAt: number;
}

let followed: OpenConnectorWaiting | null = null;

/**
 * Remembers the sign-in being followed, or forgets it. The settings close when another tab opens:
 * what is remembered here lets them follow it again when they come back.
 */
export function rememberOpenConnectorSignIn(waiting: OpenConnectorWaiting | null): void {
  followed = waiting;
}

/** The sign-in that was being followed, while it still has time; null when there is none. */
export function openConnectorSignInPending(now = Date.now()): OpenConnectorWaiting | null {
  return followed && now - followed.startedAt < SIGN_IN_FOR_MS ? followed : null;
}

/** What a request says once it ended: the line to show, or nothing while it still waits. */
export function signInOutcome(
  where: OpenConnectorConnectionRequestPayload,
  lang: UiLang,
  service: string
): { text: string; over: boolean } {
  if (where.status === "connected") return { text: itr(lang, "ocSignInConnected", { service }), over: true };
  if (where.status === "failed") {
    const reason = where.errorMessage ?? where.errorCode;
    return {
      text: reason ? itr(lang, "ocSignInFailed", { service, reason }) : itr(lang, "ocSignInFailedBare", { service }),
      over: true,
    };
  }
  if (where.status === "expired") return { text: itr(lang, "ocSignInExpired", { service }), over: true };
  return { text: "", over: false };
}

/**
 * The failure a row of a service raises when the runtime refused the key that was sent: the
 * provider verified it and said why, and the sentence names the service. Any other failure is
 * given back as it is, with the words it came with.
 */
export function refusedKeyError(lang: UiLang, service: string, error: unknown, reason: string): unknown {
  return (error as { code?: unknown } | null)?.code === "credential_verification_failed"
    ? new Error(itr(lang, "ocKeyRefused", { service, reason }))
    : error;
}

/** True when the daemon refused the request itself (a request it no longer knows, a token it lacks): asking again is useless. */
function isFinal(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

type SetTimer = (run: () => void, ms: number) => unknown;
type ClearTimer = (timer: unknown) => void;

/**
 * One read that ends by itself when the runtime stays silent. `track` is told the timer that
 * bounds it, and told again when that timer is gone, so that stopping the watch clears it too.
 */
function within<T>(
  read: () => Promise<T>,
  ms: number,
  setTimer: SetTimer,
  clearTimer: ClearTimer,
  track: (timer: unknown) => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timer: unknown;
    const done = (settle: () => void) => {
      track(null);
      clearTimer(timer);
      settle();
    };
    timer = setTimer(() => done(() => reject(new Error("The runtime did not answer in time"))), ms);
    track(timer);
    read().then(
      (value) => done(() => resolve(value)),
      (error) => done(() => reject(error))
    );
  });
}

/**
 * Asks where a sign-in stands until it ends, then says how it ended. A read that fails is asked
 * again at the next tick, unless the daemon refused it for good; past the given time the sign-in is
 * taken as expired. Returns what stops the watch, for when the settings close or another sign-in starts.
 */
export function watchOpenConnectorSignIn(input: {
  read: () => Promise<OpenConnectorConnectionRequestPayload>;
  lang: UiLang;
  /** The name of the service as the settings show it. */
  service: string;
  settled: (text: string) => void;
  /** The line for a read the daemon refused for good, in the words of the settings. */
  refused: (error: unknown) => string;
  everyMs?: number;
  forMs?: number;
  readMs?: number;
  now?: () => number;
  setTimer?: SetTimer;
  clearTimer?: ClearTimer;
}): () => void {
  const everyMs = input.everyMs ?? SIGN_IN_EVERY_MS;
  const forMs = input.forMs ?? SIGN_IN_FOR_MS;
  const readMs = input.readMs ?? SIGN_IN_READ_MS;
  const now = input.now ?? (() => Date.now());
  const setTimer: SetTimer = input.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer: ClearTimer = input.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const started = now();
  const deadline = started + forMs;
  let active = true;
  let timer: unknown = null;
  // The timer that bounds the read in flight, when one is: stopping the watch clears it too.
  let reading: unknown = null;
  const end = (text: string) => {
    active = false;
    input.settled(text);
  };
  const tick = async () => {
    if (!active) return;
    try {
      const outcome = signInOutcome(
        await within(input.read, readMs, setTimer, clearTimer, (held) => {
          reading = held;
        }),
        input.lang,
        input.service
      );
      if (!active) return;
      if (outcome.over) {
        end(outcome.text);
        return;
      }
    } catch (error) {
      if (!active) return;
      // The daemon refused the request itself: asking again would answer the same.
      if (isFinal(error)) {
        end(input.refused(error));
        return;
      }
      // The runtime could not be asked just now: the next tick asks again.
    }
    if (!active) return;
    if (now() >= deadline) {
      end(itr(input.lang, "ocSignInExpired", { service: input.service }));
      return;
    }
    timer = setTimer(() => void tick(), everyMs);
  };
  void tick();
  return () => {
    active = false;
    if (timer !== null) clearTimer(timer);
    if (reading !== null) clearTimer(reading);
  };
}
