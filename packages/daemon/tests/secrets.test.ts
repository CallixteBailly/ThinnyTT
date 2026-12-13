import { describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR } from "@thinnytt/shared";
import {
  KEYCHAIN_SERVICE,
  KeychainSecretStore,
  MemorySecretStore,
  createSecretStore,
  isValidSecretValue,
  loadSavedKey,
  type CommandRunner,
} from "../src/secrets";

// No real key here and no real Keychain: the store runs against a fake `security`.
const FAKE_KEY = "fake-key-for-tests-only";

describe("secret store of the assistant", () => {
  test("keeps a key in memory, forgets it, and says whether there is one", async () => {
    const store = new MemorySecretStore();
    expect(await store.get()).toBeNull();
    expect(await store.saved()).toBe(false);
    await store.set(FAKE_KEY);
    expect(await store.get()).toBe(FAKE_KEY);
    expect(await store.saved()).toBe(true);
    await store.delete();
    expect(await store.get()).toBeNull();
    // Forgetting a key that is not there is not an error.
    await store.delete();
  });

  test("refuses anything but one line of printable characters, without a space or a quote", async () => {
    expect(isValidSecretValue(FAKE_KEY)).toBe(true);
    expect(isValidSecretValue("short")).toBe(false);
    expect(isValidSecretValue("")).toBe(false);
    expect(isValidSecretValue("two words here")).toBe(false);
    expect(isValidSecretValue('a"quote')).toBe(false);
    expect(isValidSecretValue("a\\slash")).toBe(false);
    expect(isValidSecretValue("clé-avec-accent")).toBe(false);
    expect(isValidSecretValue("a".repeat(4097))).toBe(false);
    await new MemorySecretStore().set("deux mots").catch((error: Error) => {
      expect(error.message).toBe("invalid key");
    });
  });

  test("the default store is the Keychain on macOS, memory elsewhere or when asked", () => {
    expect(createSecretStore({ THINNY_SECRETS_STORE: "memory" })).toBeInstanceOf(MemorySecretStore);
    expect(createSecretStore({})).toBeInstanceOf(
      process.platform === "darwin" ? KeychainSecretStore : MemorySecretStore,
    );
  });
});

describe("Keychain store", () => {
  // Stands in for /usr/bin/security with the few commands the store uses.
  function fakeSecurity(item: string | null, writeLands = true) {
    const state = { item };
    const calls: Array<{ args: string[]; stdin: string | undefined }> = [];
    const run: CommandRunner = async (args, stdin) => {
      calls.push({ args: args.slice(), stdin });
      if (args[0] === "-i") {
        // Interactive mode: one command a line, the answer is not printed back.
        const match = (stdin ?? "").trim().match(
          /^add-generic-password -U -s "([^"]+)" -a "([^"]+)" -w "([^"]+)"$/,
        );
        if (match && writeLands) state.item = match[3]!;
        return { exitCode: 0, stdout: "" };
      }
      if (args[0] === "delete-generic-password") {
        const wasThere = state.item !== null;
        state.item = null;
        return { exitCode: wasThere ? 0 : 44, stdout: "" };
      }
      if (args.includes("-w")) {
        return state.item ? { exitCode: 0, stdout: `${state.item}\n` } : { exitCode: 44, stdout: "" };
      }
      return { exitCode: state.item ? 0 : 44, stdout: "" };
    };
    return { run, calls, state };
  }

  test("reads the key with find-generic-password and gives null when there is none", async () => {
    const { run, calls } = fakeSecurity(FAKE_KEY);
    const store = new KeychainSecretStore(run);
    expect(await store.get()).toBe(FAKE_KEY);
    expect(calls[0]!.args).toEqual([
      "find-generic-password",
      "-s",
      KEYCHAIN_SERVICE,
      "-a",
      "assistant",
      "-w",
    ]);
    const { run: empty } = fakeSecurity(null);
    expect(await new KeychainSecretStore(empty).get()).toBeNull();
  });

  test("says whether a key is there without reading it", async () => {
    const { run, calls } = fakeSecurity(FAKE_KEY);
    expect(await new KeychainSecretStore(run).saved()).toBe(true);
    expect(calls[0]!.args.includes("-w")).toBe(false);
  });

  test("writes a key through the standard input of security, never among its arguments", async () => {
    const { run, calls, state } = fakeSecurity(null);
    const store = new KeychainSecretStore(run);
    await store.set(FAKE_KEY);
    expect(state.item).toBe(FAKE_KEY);
    expect(calls[0]!.args).toEqual(["-i"]);
    expect(calls[0]!.stdin).toContain(FAKE_KEY);
    expect(calls[0]!.stdin).toContain(`${KEYCHAIN_SERVICE}`);
    expect(JSON.stringify(calls.map((call) => call.args))).not.toContain(FAKE_KEY);
    expect(await store.get()).toBe(FAKE_KEY);
  });

  test("refuses a bad key before running anything", async () => {
    const { run, calls } = fakeSecurity(null);
    const store = new KeychainSecretStore(run);
    await expect(store.set("deux mots")).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  test("reports a write that did not land", async () => {
    const { run } = fakeSecurity(null, false);
    const store = new KeychainSecretStore(run);
    await expect(store.set(FAKE_KEY)).rejects.toThrow();
  });

  test("deletes the key, and says nothing when there was none", async () => {
    const { run, calls, state } = fakeSecurity(FAKE_KEY);
    const store = new KeychainSecretStore(run);
    await store.delete();
    expect(calls[0]!.args).toEqual(["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", "assistant"]);
    expect(state.item).toBeNull();
    await store.delete();
    expect(await store.get()).toBeNull();
  });

  test("keeps separate connectors under their own service and account, and refuses unsafe names", async () => {
    const { run, calls } = fakeSecurity(null);
    const store = new KeychainSecretStore(run, "thinnytt.telegram", "bot");
    await store.set(FAKE_KEY);
    expect(calls[0]!.stdin).toBe(`add-generic-password -U -s "thinnytt.telegram" -a "bot" -w "${FAKE_KEY}"\n`);
    expect(() => new KeychainSecretStore(run, 'bad"service', "bot")).toThrow("invalid keychain entry");
  });
});

describe("key of the assistant loaded into the environment", () => {
  test("fills the variable of the daemon when it is empty", async () => {
    const env: Record<string, string | undefined> = {};
    await loadSavedKey(new MemorySecretStore(FAKE_KEY), env);
    expect(env[ASSISTANT_KEY_VAR]).toBe(FAKE_KEY);
  });

  test("leaves a variable set at launch alone, and sets nothing without a saved key", async () => {
    const set: Record<string, string | undefined> = { [ASSISTANT_KEY_VAR]: "fake-launch-key-for-tests" };
    await loadSavedKey(new MemorySecretStore(FAKE_KEY), set);
    expect(set[ASSISTANT_KEY_VAR]).toBe("fake-launch-key-for-tests");

    const empty: Record<string, string | undefined> = {};
    await loadSavedKey(new MemorySecretStore(null), empty);
    expect(empty).toEqual({});
  });
});
