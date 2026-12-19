import { beforeEach, describe, expect, test } from "bun:test";
import type { OpenConnectorConnectionRequestPayload } from "../src/api";
import {
  SIGN_IN_FOR_MS,
  openConnectorSignInPending,
  rememberOpenConnectorSignIn,
  refusedKeyError,
  signInOutcome,
  watchOpenConnectorSignIn,
} from "../src/components/settings/openConnectorSignIn";

// The clock and the timers are fakes held in memory: the watch is driven by hand.

const where = (status: string, patch: Partial<OpenConnectorConnectionRequestPayload> = {}): OpenConnectorConnectionRequestPayload => ({
  status,
  service: "github",
  appId: null,
  errorCode: null,
  errorMessage: null,
  ...patch,
});

/** A clock that only moves when told, and timers that only run when fired. */
function clock() {
  let now = 1_000_000;
  const timers: Array<{ at: number; run: () => void }> = [];
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    pending: () => timers.length,
    fire: async () => {
      const next = timers.shift();
      if (next) next.run();
      // The tick of the watch is a short chain of promises: a few turns let it finish.
      for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    },
    setTimer: (run: () => void, ms: number) => {
      timers.push({ at: now + ms, run });
      return timers.length;
    },
    clearTimer: (timer: unknown) => {
      const index = Number(timer) - 1;
      if (timers[index]) timers.splice(index, 1);
    },
  };
}

/** What the settings say of a read the daemon refused for good. */
const refused = (error: unknown) => `refused: ${String((error as { code?: string }).code)}`;

describe("a sign-in of an OpenConnector service, followed from the settings", () => {
  beforeEach(() => rememberOpenConnectorSignIn(null));

  test("ends at once when the account is already there", async () => {
    const time = clock();
    let reads = 0;
    const said: string[] = [];
    watchOpenConnectorSignIn({
      read: async () => {
        reads += 1;
        return where("connected");
      },
      lang: "fr",
      service: "GitHub",
      settled: (text) => said.push(text),
      refused,
      ...time,
    });
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    expect(said).toEqual(["GitHub est connecté."]);
    expect(reads).toBe(1);
    expect(time.pending()).toBe(0);
  });

  test("asks again every few seconds while the person has not signed in yet", async () => {
    const time = clock();
    const answers = [where("initiated"), where("initiated"), where("connected", { appId: "github:work" })];
    let reads = 0;
    const said: string[] = [];
    watchOpenConnectorSignIn({
      read: async () => {
        reads += 1;
        return answers[reads - 1] ?? where("initiated");
      },
      lang: "fr",
      service: "GitHub",
      settled: (text) => said.push(text),
      refused,
      ...time,
    });
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    expect(reads).toBe(1);
    expect(said).toEqual([]);
    // One timer waits: the next tick. The one that bounded the read is gone.
    expect(time.pending()).toBe(1);
    await time.fire();
    expect(reads).toBe(2);
    expect(time.pending()).toBe(1);
    await time.fire();
    expect(reads).toBe(3);
    expect(said).toEqual(["GitHub est connecté."]);
    // It is over: nothing is asked again.
    expect(time.pending()).toBe(0);
    await time.fire();
    expect(reads).toBe(3);
  });

  test("says why a sign-in failed, and that an expired page asks to start again", () => {
    expect(signInOutcome(where("failed", { errorMessage: "access denied" }), "fr", "GitHub")).toEqual({
      text: "La connexion de GitHub a échoué : access denied",
      over: true,
    });
    // Without a message, the code of the failure is said.
    expect(signInOutcome(where("failed", { errorCode: "access_denied" }), "en", "GitHub")).toEqual({
      text: "The sign-in of GitHub failed: access_denied",
      over: true,
    });
    // Without either, the failure is said whole: no line that ends on nothing.
    expect(signInOutcome(where("failed"), "fr", "GitHub")).toEqual({
      text: "La connexion de GitHub a échoué, sans que le runtime en dise la raison.",
      over: true,
    });
    expect(signInOutcome(where("expired"), "fr", "GitHub")).toEqual({
      text: "La page de connexion de GitHub a expiré : recommence.",
      over: true,
    });
    expect(signInOutcome(where("expired"), "en", "GitHub")).toEqual({
      text: "The sign-in page of GitHub expired: start again.",
      over: true,
    });
    // A status never heard of is taken as a sign-in that still waits.
    expect(signInOutcome(where("pending"), "fr", "GitHub")).toEqual({ text: "", over: false });
  });

  test("asks again after a read that failed", async () => {
    const time = clock();
    let reads = 0;
    const said: string[] = [];
    watchOpenConnectorSignIn({
      read: async () => {
        reads += 1;
        if (reads === 1) throw new Error("HTTP 502");
        return where("connected");
      },
      lang: "fr",
      service: "GitHub",
      settled: (text) => said.push(text),
      refused,
      ...time,
    });
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    expect(said).toEqual([]);
    expect(time.pending()).toBe(1);
    await time.fire();
    expect(reads).toBe(2);
    expect(said).toEqual(["GitHub est connecté."]);
  });

  test("ends when the daemon refuses the request for good, in the words of the settings", async () => {
    // The administrator token was forgotten while the person was signing in: asking again says the same.
    const time = clock();
    let reads = 0;
    const said: string[] = [];
    watchOpenConnectorSignIn({
      read: async () => {
        reads += 1;
        throw Object.assign(new Error("A valid administrator bearer token is required."), { status: 409, code: "admin_token_required" });
      },
      lang: "fr",
      service: "GitHub",
      settled: (text) => said.push(text),
      refused,
      ...time,
    });
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    expect(said).toEqual(["refused: admin_token_required"]);
    expect(reads).toBe(1);
    expect(time.pending()).toBe(0);

    // A request the daemon no longer knows ends the watch the same way.
    const gone = clock();
    const goneSaid: string[] = [];
    watchOpenConnectorSignIn({
      read: async () => {
        throw Object.assign(new Error("HTTP 404"), { status: 404 });
      },
      lang: "fr",
      service: "GitHub",
      settled: (text) => goneSaid.push(text),
      refused: (error) => `refused: ${String((error as { status?: number }).status)}`,
      ...gone,
    });
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    expect(goneSaid).toEqual(["refused: 404"]);
    expect(gone.pending()).toBe(0);
  });

  test("waits no longer than its time for an answer that never comes", async () => {
    const time = clock();
    let reads = 0;
    const said: string[] = [];
    watchOpenConnectorSignIn({
      read: () => {
        reads += 1;
        return reads === 1 ? new Promise<OpenConnectorConnectionRequestPayload>(() => undefined) : Promise.resolve(where("connected"));
      },
      lang: "en",
      service: "GitHub",
      settled: (text) => said.push(text),
      refused,
      ...time,
    });
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    // Only the timer that bounds the read waits.
    expect(time.pending()).toBe(1);
    await time.fire();
    // The read was given up without ending the watch: one timer waits, the next tick.
    expect(reads).toBe(1);
    expect(said).toEqual([]);
    expect(time.pending()).toBe(1);
    // That tick asks again, and this time the answer comes.
    await time.fire();
    expect(reads).toBe(2);
    expect(said).toEqual(["GitHub is connected."]);
    expect(time.pending()).toBe(0);
  });

  test("gives up after ten minutes, to the second, and stops when told to", async () => {
    const time = clock();
    let reads = 0;
    const said: string[] = [];
    watchOpenConnectorSignIn({
      read: async () => {
        reads += 1;
        return where("initiated");
      },
      lang: "en",
      service: "GitHub",
      settled: (text) => said.push(text),
      refused,
      ...time,
    });
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    // Four seconds before the ten minutes: the sign-in is still followed.
    time.advance(SIGN_IN_FOR_MS - 4_000);
    await time.fire();
    expect(reads).toBe(2);
    expect(said).toEqual([]);
    expect(time.pending()).toBe(1);
    // Past them: the tick that reads again is the last, and says that the page expired.
    time.advance(4_000);
    await time.fire();
    expect(reads).toBe(3);
    expect(said).toEqual(["The sign-in page of GitHub expired: start again."]);
    expect(time.pending()).toBe(0);

    // Stopped: the timers waiting are cleared, and a read that ends late says nothing.
    const late = clock();
    let lateReads = 0;
    const lateSaid: string[] = [];
    const stopLate = watchOpenConnectorSignIn({
      read: () => {
        lateReads += 1;
        return new Promise<OpenConnectorConnectionRequestPayload>(() => undefined);
      },
      lang: "en",
      service: "GitHub",
      settled: (text) => lateSaid.push(text),
      refused,
      ...late,
    });
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    expect(late.pending()).toBe(1);
    stopLate();
    expect(late.pending()).toBe(0);
    await late.fire();
    expect(lateReads).toBe(1);
    expect(lateSaid).toEqual([]);
  });

  test("raises a key the provider refused as an error that names the service, and gives any other failure back as it is", () => {
    // Invented, and refused before it is sent anywhere: the runtime of a test never sees it.
    const badKey = Object.assign(new Error("Bad credentials [credential_verification_failed]"), {
      status: 502,
      code: "credential_verification_failed",
    });
    // An error, and not a bare text: the settings read the message of what was thrown.
    expect(refusedKeyError("fr", "GitHub", badKey, badKey.message)).toEqual(
      new Error("GitHub a refusé cette clé : Bad credentials [credential_verification_failed]")
    );
    expect(refusedKeyError("en", "GitHub", badKey, badKey.message)).toEqual(
      new Error("GitHub refused this key: Bad credentials [credential_verification_failed]")
    );
    const unreachable = Object.assign(new Error("OpenConnector could not be reached"), { status: 502 });
    expect(refusedKeyError("fr", "GitHub", unreachable, unreachable.message)).toBe(unreachable);
    const lacking = Object.assign(new Error("A token is required"), { status: 409, code: "not_configured" });
    expect(refusedKeyError("fr", "GitHub", lacking, lacking.message)).toBe(lacking);
  });

  test("remembers the sign-in being followed while the settings are closed, for as long as its page lives", () => {
    const startedAt = 1_000_000;
    expect(openConnectorSignInPending(startedAt)).toBeNull();
    const waiting = { service: "github", name: "GitHub", requestId: "req-12345678", startedAt };
    rememberOpenConnectorSignIn(waiting);
    // Back a minute later: the sign-in is taken up again.
    expect(openConnectorSignInPending(startedAt + 60_000)).toEqual(waiting);
    // Back after its page expired: nothing is followed, and no button stays held.
    expect(openConnectorSignInPending(startedAt + SIGN_IN_FOR_MS)).toBeNull();
    rememberOpenConnectorSignIn(null);
    expect(openConnectorSignInPending(startedAt + 1_000)).toBeNull();
  });
});
