import { afterEach, describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR } from "@thinnytt/shared";
import { agentEnvironment } from "../src/adapters/types";

// An invented key: nothing here reaches a model.
const SAVED = "fake-saved-key-for-tests";

describe("environment given to an agent", () => {
  afterEach(() => {
    delete process.env[ASSISTANT_KEY_VAR];
    delete process.env.THINNY_TEST_MARKER;
  });

  test("carries the environment of the daemon without the key of its assistant", () => {
    process.env[ASSISTANT_KEY_VAR] = SAVED;
    process.env.THINNY_TEST_MARKER = "kept";
    const env = agentEnvironment({ THINNY_TEST_EXTRA: "added", THINNY_TEST_BLANK: undefined });
    expect(env[ASSISTANT_KEY_VAR]).toBeUndefined();
    expect(Object.values(env).includes(SAVED)).toBe(false);
    expect(env.THINNY_TEST_MARKER).toBe("kept");
    expect(env.THINNY_TEST_EXTRA).toBe("added");
    expect("THINNY_TEST_BLANK" in env).toBe(false);
  });
});
