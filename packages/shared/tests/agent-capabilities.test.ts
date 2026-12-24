import { describe, expect, test } from "bun:test";
import { CAPABILITY_KEYS, DEFAULT_CAPABILITIES, type CapabilityKey } from "../src";

describe("the capabilities of an agent", () => {
  test("twelve keys, each a boolean, all false by default", () => {
    expect(CAPABILITY_KEYS).toEqual([
      "discovery", "resume", "streaming", "thinking", "approvals", "contextGauge",
      "usage", "mcpServers", "deniedTools", "skills", "unattended", "selfSufficient",
    ]);
    expect(Object.keys(DEFAULT_CAPABILITIES).sort()).toEqual([...CAPABILITY_KEYS].sort());
    for (const key of CAPABILITY_KEYS) expect(DEFAULT_CAPABILITIES[key]).toBe(false);
  });

  test("a flag declared is a key of the interface", () => {
    // A typo in a flag compiles nowhere: the type of the constant refuses it here.
    const all: Record<CapabilityKey, boolean> = { ...DEFAULT_CAPABILITIES, discovery: true };
    expect(all.discovery).toBe(true);
  });
});
