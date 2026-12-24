import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createShellTool } from "../src/thinny-agent/tools/shell";
import type { AgentToolContext } from "../src/thinny-agent/types";

// Every case of the brief lives under one folder made by mkdtempSync. The
// home of the context is that folder too: the test reads nothing of the real
// home.
const root = mkdtempSync(join(tmpdir(), "thinny-shell-"));
const home = realpathSync(root);
mkdirSync(join(root, "project"));
const workspace = realpathSync(join(root, "project"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const askTool = createShellTool({ approvals: () => "ask" });
const neverTool = createShellTool({ approvals: () => "never" });
const envTool = createShellTool({
  approvals: () => "ask",
  env: { THINNY_ASSISTANT_KEY: "thinny-test-secret-value", PATH: process.env.PATH },
});
// The list the adapter of a tool would hand over: the config of ZCode in the home of the test.
const wiredTool = createShellTool({
  approvals: () => "ask",
  credentialFiles: [join(home, ".zcode", "v2", "config.json")],
});
// The list of Claude Code: its settings file in the home, which may carry a key in its env block.
const settingsTool = createShellTool({
  approvals: () => "ask",
  credentialFiles: [join(home, ".claude", "settings.json")],
});

function makeCtx(signal?: AbortSignal): AgentToolContext {
  return {
    cwd: workspace,
    signal: signal ?? new AbortController().signal,
    readFiles: new Set<string>(),
    home,
  };
}

describe("bash", () => {
  test("echo hello runs on its own and the summary is the command", async () => {
    const decision = askTool.decide({ command: "echo hello" }, makeCtx());
    expect(decision.decision).toBe("run");
    const result = await askTool.run({ command: "echo hello" }, makeCtx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain("hello");
    expect(result.summary).toBe("echo hello");
  });

  test("the allowlist holds no key: THINNY_ASSISTANT_KEY does not reach the shell", async () => {
    const result = await envTool.run({ command: 'echo "[$THINNY_ASSISTANT_KEY]"' }, makeCtx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain("[]");
    expect(result.output).not.toContain("thinny-test-secret-value");
  });

  test("an exit code that is not zero answers ok false and says the code", async () => {
    const result = await askTool.run({ command: "exit 3" }, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toContain("Exit code: 3");
    expect(result.summary).toMatch(/exit code 3/);
  });

  test("a timeout stops the command and answers under three seconds", async () => {
    const started = Date.now();
    const result = await askTool.run({ command: "sleep 5", timeout: 200 }, makeCtx());
    const elapsed = Date.now() - started;
    expect(result.ok).toBe(false);
    expect(result.output).toContain("Stopped after 0.2 s");
    expect(elapsed).toBeLessThan(3000);
  });

  test("a cancellation stops the group and no process of the run survives", async () => {
    const marker = `marker-thinny-shell-${Date.now()}-${process.pid}`;
    const controller = new AbortController();
    const stop = setTimeout(() => controller.abort(), 200);
    const started = Date.now();
    const result = await askTool.run(
      { command: `sleep 5 # ${marker}` },
      makeCtx(controller.signal),
    );
    clearTimeout(stop);
    const elapsed = Date.now() - started;
    expect(result.ok).toBe(false);
    expect(result.output.startsWith("Cancelled")).toBe(true);
    expect(elapsed).toBeLessThan(3000);
    // The process of the run and its children are gone: pgrep finds nothing.
    let found = true;
    for (let i = 0; i < 30; i += 1) {
      const probe = Bun.spawnSync(["pgrep", "-f", marker]);
      found = probe.exitCode === 0;
      if (!found) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(found).toBe(false);
  });

  test("a grandchild that ignores SIGTERM is killed by the group two seconds later", async () => {
    const marker = `ignoreterm-thinny-shell-${Date.now()}-${process.pid}`;
    // The command ignores SIGTERM and stays alive; the classifier classes it
    // ask, so the approval of the owner lifts the question.
    const command =
      `python3 -c "import signal,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); ` +
      `time.sleep(8)  # ${marker}"`;
    const decision = askTool.decide({ command }, makeCtx());
    expect(decision.decision).toBe("ask");
    const started = Date.now();
    const result = await askTool.run({ command, timeout: 300 }, makeCtx(), true);
    const elapsed = Date.now() - started;
    expect(result.ok).toBe(false);
    expect(result.output).toContain("Stopped after 0.3 s");
    expect(elapsed).toBeLessThan(4000);
    // Nothing of the group survives the SIGKILL of the grace.
    let found = true;
    for (let i = 0; i < 40; i += 1) {
      const probe = Bun.spawnSync(["pgrep", "-f", marker]);
      found = probe.exitCode === 0;
      if (!found) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(found).toBe(false);
    // The run must have ended every process; make sure none survives the test.
    Bun.spawnSync(["pkill", "-f", marker]);
  }, 15000);

  test("a big output is cut for the model and for the page", async () => {
    const result = await askTool.run({ command: "yes | head -c 400000" }, makeCtx());
    expect(result.ok).toBe(true);
    expect(result.output.length).toBeLessThanOrEqual(30000);
    expect(result.output).toMatch(/cut/i);
    expect(result.outputFull).toBeDefined();
    expect((result.outputFull ?? "").length).toBeLessThanOrEqual(200000);
    expect((result.outputFull ?? "").length).toBeGreaterThan(100000);
  });

  describe("the verdicts of decide", () => {
    test("git push asks when the owner asks, runs when the owner never asks", () => {
      const askDecision = askTool.decide({ command: "git push" }, makeCtx());
      expect(askDecision.decision).toBe("ask");
      const neverDecision = neverTool.decide({ command: "git push" }, makeCtx());
      expect(neverDecision.decision).toBe("run");
    });

    test("sudo ls is denied whatever the owner answered", () => {
      const decision = neverTool.decide({ command: "sudo ls" }, makeCtx());
      expect(decision.decision).toBe("deny");
      expect(decision.reason).toMatch(/never run/);
    });

    test("the description of a question names the whole command before the reason (P2-x)", () => {
      const decision = askTool.decide({ command: "git push origin main" }, makeCtx());
      expect(decision.decision).toBe("ask");
      expect(decision.reason).toBe(
        "Asks to run: git push origin main. Why: Asks: \"git push\" publishes outside the project."
      );
    });

    test("a command over 400 characters is cut in the description", () => {
      const command = `git push ${"x".repeat(500)}`;
      const decision = askTool.decide({ command }, makeCtx());
      expect(decision.decision).toBe("ask");
      expect(decision.reason.startsWith(`Asks to run: ${command.slice(0, 400)}...`)).toBe(true);
      expect(decision.reason).toContain("Why:");
    });

    test("the config of another tool asks only with the list of its adapter", () => {
      const config = join(home, ".zcode", "v2", "config.json");
      const command = `cat ${config}`;
      // Without the list: a plain file of the home, safe.
      const bare = askTool.decide({ command }, makeCtx());
      expect(bare.decision).toBe("run");
      // With the list: a file of secrets, and the refusal of a run unapproved.
      const decision = wiredTool.decide({ command }, makeCtx());
      expect(decision.decision).toBe("ask");
      expect(decision.reason).toContain(`Asks to run: ${command}`);
      expect(decision.reason).toContain("file of secrets");
    });
  });

  test("a command on a file of credentials of another tool runs nothing unapproved", async () => {
    const command = `cat ${join(home, ".zcode", "v2", "config.json")}`;
    const result = await wiredTool.run({ command }, makeCtx(), false);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/file of secrets/);
    expect(result.output).not.toContain("Exit code:");
  });

  test("the settings file of Claude Code in the home asks with the list of its adapter", () => {
    const command = `cat ${join(home, ".claude", "settings.json")}`;
    // Without the list in the tool, the file is an ordinary file of the home.
    expect(askTool.decide({ command }, makeCtx()).decision).toBe("run");
    // With the list: a file that may carry a key in an env block asks.
    const decision = settingsTool.decide({ command }, makeCtx());
    expect(decision.decision).toBe("ask");
    expect(decision.reason).toContain("Asks to run:");
    expect(decision.reason).toContain("file of secrets");
  });

  test("a cat of the settings file of another tool runs nothing unapproved", async () => {
    const command = `cat ${join(home, ".claude", "settings.json")}`;
    const result = await settingsTool.run({ command }, makeCtx(), false);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/file of secrets/);
    expect(result.output).not.toContain("Exit code:");
  });

  test("a command the classifier denies runs nothing, even approved", async () => {
    const result = await askTool.run({ command: "sudo ls" }, makeCtx(), true);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/never run/);
    expect(result.output).not.toContain("Exit code:");
  });

  test("a command the classifier asks runs nothing unapproved and runs approved", async () => {
    const refused = await askTool.run({ command: "git push" }, makeCtx(), false);
    expect(refused.ok).toBe(false);
    expect(refused.output).toMatch(/publishes outside the project/);
    expect(refused.output).not.toContain("Exit code:");
    // In a folder that is no repository the run happens and fails: the proof
    // that the approval lifted the question.
    const ran = await askTool.run({ command: "git push" }, makeCtx(), true);
    expect(ran.output).toContain("Exit code:");
    expect(ran.output).toMatch(/not a git repository/i);
  });

  test("a folder of the project that is gone refuses without running", async () => {
    const goneCtx: AgentToolContext = {
      cwd: join(root, "gone-folder"),
      signal: new AbortController().signal,
      readFiles: new Set<string>(),
      home,
    };
    const result = await askTool.run({ command: "echo hi" }, goneCtx);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/folder of the project is gone/i);
    expect(result.output).not.toContain("Exit code:");
  });

  test("a missing command names the argument", async () => {
    const result = await askTool.run({}, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toContain("command");
  });
});
