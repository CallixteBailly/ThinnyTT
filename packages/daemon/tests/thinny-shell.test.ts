import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
// Ruling P4-e, rule 5: a link of the workspace is judged at run time on the
// file it points to. The fixture of the daemon holds a token in this test only.
mkdirSync(join(home, ".thinnytt"), { recursive: true });
writeFileSync(join(home, ".thinnytt", "daemon.json"), "{\"token\": \"test-key-not-a-secret\"}\n");
symlinkSync(join(home, ".thinnytt", "daemon.json"), join(workspace, "leak.json"));
writeFileSync(join(home, "outside.txt"), "out\n");
symlinkSync(join(home, "outside.txt"), join(workspace, "plain-link.txt"));
// The bare wildcard fixture: a file of secrets named without a dot, caught by
// its name alone.
writeFileSync(join(workspace, "credentials.json"), "token=test-key-not-a-secret\n");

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

  test("runs through the shell the machine names in THINNY_SHELL", async () => {
    // A fake sh the test names in THINNY_SHELL: it prints its arguments
    // instead of running them, so the output shows the flags the helper gave
    // it. A tool still written on the zsh of the Mac would not reach it.
    const fake = join(root, "fake-shell-sh");
    writeFileSync(fake, "#!/bin/sh\nfor arg in \"$@\"; do\n  printf '%s\\n' \"$arg\"\ndone\n");
    chmodSync(fake, 0o755);
    const saved = process.env.THINNY_SHELL;
    process.env.THINNY_SHELL = fake;
    try {
      const result = await askTool.run({ command: "echo hello" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toContain("-c");
      expect(result.output).toContain("echo hello");
      // No set -f: under bash that letter would mean noglob and turn the
      // joker off, and the policy of the commands counts on the expansion.
      expect(result.output).not.toContain("set -f");
    } finally {
      if (saved === undefined) delete process.env.THINNY_SHELL;
      else process.env.THINNY_SHELL = saved;
    }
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
    test("git push asks whatever the setting is: the loop applies P2-r under never", () => {
      const askDecision = askTool.decide({ command: "git push" }, makeCtx());
      expect(askDecision.decision).toBe("ask");
      // Ruling P2-z: decide answers ask always, the shape the tools of files
      // have; under never the loop runs the call with approved = true.
      const neverDecision = neverTool.decide({ command: "git push" }, makeCtx());
      expect(neverDecision.decision).toBe("ask");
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
        "Asks to run: git push origin main. Why: \"git push\" publishes outside the project."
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
      // With the list: a file of agent credentials, and the refusal of a run unapproved.
      const decision = wiredTool.decide({ command }, makeCtx());
      expect(decision.decision).toBe("ask");
      expect(decision.reason).toContain(`Asks to run: ${command}`);
      expect(decision.reason).toContain("file of agent credentials");
      // The one question the mode "full" keeps: the decision carries the sentence the
      // loop gives the model under that mode.
      expect(decision.refusal).toContain("the command names a file of credentials of another tool.");
    });

    test("a question about an ordinary file carries no refusal: the mode full approves it", () => {
      const decision = askTool.decide({ command: `echo x > ${join(home, "outside.txt")}` }, makeCtx());
      expect(decision.decision).toBe("ask");
      expect(decision.refusal).toBeUndefined();
    });
  });

  test("a command on a file of credentials of another tool runs nothing unapproved", async () => {
    const command = `cat ${join(home, ".zcode", "v2", "config.json")}`;
    const result = await wiredTool.run({ command }, makeCtx(), false);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/file of agent credentials/);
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
    expect(decision.reason).toContain("file of agent credentials");
  });

  test("a cat of the settings file of another tool runs nothing unapproved", async () => {
    const command = `cat ${join(home, ".claude", "settings.json")}`;
    const result = await settingsTool.run({ command }, makeCtx(), false);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/file of agent credentials/);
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

  test("a command that reads a link to a file of secrets refuses at run time, approved or not", async () => {
    // Moved to deny by P4-s: decide runs the link gate, which refuses the
    // read through the link with no approval possible.
    const decision = askTool.decide({ command: "cat leak.json" }, makeCtx());
    expect(decision.decision).toBe("deny");
    const refused = await askTool.run({ command: "cat leak.json" }, makeCtx(), true);
    expect(refused.ok).toBe(false);
    expect(refused.output).toContain("is a link to a file of secrets");
    expect(refused.output).toContain("daemon.json");
    expect(refused.output).not.toContain("test-key-not-a-secret");
    expect(refused.output).not.toContain("Exit code:");
    const unapproved = await askTool.run({ command: "cat leak.json" }, makeCtx(), false);
    expect(unapproved.ok).toBe(false);
    expect(unapproved.output).not.toContain("test-key-not-a-secret");
  });

  test("a link to an ordinary file reads at run time", async () => {
    const result = await askTool.run({ command: "cat plain-link.txt" }, makeCtx(), true);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("out");
  });

  // -------------------------------------------------------------------------
  // The bare wildcard at run time (the residual of Ruling P4-e): the pure
  // classifier is blind to a folder, the tool of shell is not.
  // -------------------------------------------------------------------------

  test("cat * in a folder that holds a file of secrets refuses, approved or not", async () => {
    // Moved to deny by P4-s: decide runs the run-time gate, whose expansion
    // really holds credentials.json (the pure layer alone is blind).
    const decision = askTool.decide({ command: "cat *" }, makeCtx());
    expect(decision.decision).toBe("deny");
    const refused = await askTool.run({ command: "cat *" }, makeCtx(), true);
    expect(refused.ok).toBe(false);
    expect(refused.output).toContain("names a file of secrets");
    expect(refused.output).toContain("credentials.json");
    expect(refused.output).not.toContain("test-key-not-a-secret");
    expect(refused.output).not.toContain("Exit code:");
    const unapproved = await askTool.run({ command: "cat *" }, makeCtx(), false);
    expect(unapproved.ok).toBe(false);
    expect(unapproved.output).not.toContain("test-key-not-a-secret");
  });

  test("the setting never still refuses the bare wildcard", async () => {
    const result = await neverTool.run({ command: "cat *" }, makeCtx(), true);
    expect(result.ok).toBe(false);
    expect(result.output).toContain("names a file of secrets");
  });

  test("cat * in a folder that holds no file of secrets runs", async () => {
    const clean = join(workspace, "clean");
    mkdirSync(clean, { recursive: true });
    writeFileSync(join(clean, "a.txt"), "ordinary\n");
    const ctx = { ...makeCtx(), cwd: clean };
    const result = await askTool.run({ command: "cat *" }, ctx, true);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("ordinary");
  });

  test("cat sub/* with the secret in another folder runs", async () => {
    const result = await askTool.run({ command: "cat sub/*" }, makeCtx(), true);
    expect(result.output).not.toContain("names a file of secrets");
    expect(result.output).toContain("Exit code");
  });

  test("ls * with the secret beside runs: it lists names alone", async () => {
    const result = await askTool.run({ command: "ls *" }, makeCtx(), true);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("credentials.json");
  });

  test("cat ./* is judged like *", async () => {
    const refused = await askTool.run({ command: "cat ./*" }, makeCtx(), true);
    expect(refused.ok).toBe(false);
    expect(refused.output).toContain("names a file of secrets");
  });

  test("a word with ? is judged by both layers: the letters ask, the disk refuses", async () => {
    // .en? names .env by its letters alone: the pure classifier asks. Ruling
    // P4-g: the run-time gate judges every unescaped wildcard word on the
    // disk, so the read of the file it really reaches refuses, approval or
    // not: the model named a pattern, never the file.
    writeFileSync(join(workspace, ".env"), "SECRET=1\n");
    // Moved to deny by P4-s: decide runs the run-time gate on the word, whose
    // expansion really holds .env; the pure layer alone asked.
    const decision = askTool.decide({ command: "cat .en?" }, makeCtx());
    expect(decision.decision).toBe("deny");
    const refused = await askTool.run({ command: "cat .en?" }, makeCtx(), true);
    expect(refused.ok).toBe(false);
    expect(refused.output).toContain("names a file of secrets");
    expect(refused.output).toContain(".env");
    expect(refused.output).not.toContain("SECRET=1");
    // Beside no .env at all, the word names nothing real: the ask of the
    // letters lifts like any ask, and the shell answers no matches.
    const gone = await askTool.run({ command: "cat nope.en?" }, makeCtx(), true);
    expect(gone.output).not.toContain("names a file of secrets");
  });

  test("the list of credentials catches a bare star over a folder of a tool", async () => {
    const fakeHome = realpathSync(mkdtempSync(join(tmpdir(), "thinny-shell-fakehome-")));
    try {
      mkdirSync(join(fakeHome, ".zcode", "v2"), { recursive: true });
      writeFileSync(join(fakeHome, ".zcode", "v2", "config.json"), "{\"apiKey\": \"test-key-not-a-secret\"}");
      const wired = createShellTool({
        approvals: () => "ask",
        credentialFiles: [join(fakeHome, ".zcode", "v2", "config.json")],
      });
      const ctx = { ...makeCtx(), cwd: join(fakeHome, ".zcode", "v2"), home: fakeHome };
      const refused = await wired.run({ command: "cat *" }, ctx, true);
      expect(refused.ok).toBe(false);
      expect(refused.output).toContain("names a file of secrets");
      expect(refused.output).toContain("config.json");
      expect(refused.output).not.toContain("test-key-not-a-secret");
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  test("a folder that cannot be read asks and never refuses", async () => {
    const locked = join(workspace, "locked");
    mkdirSync(locked, { recursive: true });
    writeFileSync(join(locked, "credentials.json"), "token=x\n");
    chmodSync(locked, 0o000);
    try {
      const result = await askTool.run({ command: "cat locked/*" }, makeCtx(), false);
      expect(result.ok).toBe(false);
      expect(result.output).toContain("could not be read");
      expect(result.output).not.toContain("names a file of secrets");
      // Approved, the question of the gate is lifted like any ask: the shell
      // then fails on the folder itself, which the exit code says.
      const approved = await askTool.run({ command: "cat locked/*" }, makeCtx(), true);
      expect(approved.output).not.toContain("names a file of secrets");
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  // -------------------------------------------------------------------------
  // Ruling P4-g: every word holding an unescaped wildcard passes the run-time
  // gate, a bare star or not. The patterns whose letters miss the target name
  // are judged on what they really name.
  // -------------------------------------------------------------------------

  test("cat leak.* over a link to a file of secrets refuses, approved or not", async () => {
    for (const approved of [true, false]) {
      const result = await askTool.run({ command: "cat leak.*" }, makeCtx(), approved);
      expect(result.ok).toBe(false);
      expect(result.output).toContain("names a file of secrets");
      expect(result.output).toContain("daemon.json");
      expect(result.output).not.toContain("test-key-not-a-secret");
      expect(result.output).not.toContain("Exit code:");
    }
  });

  test("cat leak*json over a link to a file of secrets refuses, approved or not", async () => {
    for (const approved of [true, false]) {
      const result = await askTool.run({ command: "cat leak*json" }, makeCtx(), approved);
      expect(result.ok).toBe(false);
      expect(result.output).toContain("names a file of secrets");
      expect(result.output).not.toContain("test-key-not-a-secret");
    }
  });

  test("an everyday cat src/*.ts still runs", async () => {
    mkdirSync(join(workspace, "src"), { recursive: true });
    writeFileSync(join(workspace, "src", "a.ts"), "export const a = 1;\n");
    const result = await askTool.run({ command: "cat src/*.ts" }, makeCtx(), true);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("export const a = 1;");
  });

  test("an escaped star is a literal name, judged by its letters alone", async () => {
    // The shell would fail on the file named *: the gate is not a refusal here.
    const result = await askTool.run({ command: "cat \\*" }, makeCtx(), true);
    expect(result.ok).toBe(false);
    expect(result.output).not.toContain("names a file of secrets");
  });
});

// -------------------------------------------------------------------------
// Fix round 3, at run time.
// -------------------------------------------------------------------------

describe("at run time, the patterns and the variables", () => {
  function projectCtx(folder: string): AgentToolContext {
    return { ...makeCtx(), cwd: folder };
  }

  test("find -exec cat over a quoted pattern that names a secret refuses (P4-o)", async () => {
    for (const approved of [true, false]) {
      const result = await askTool.run(
        { command: "find . -name 'leak*' -exec cat {} +" },
        projectCtx(workspace),
        approved,
      );
      expect(result.ok).toBe(false);
      expect(result.output).toContain("names a file of secrets");
      expect(result.output).toContain("daemon.json");
      expect(result.output).not.toContain("test-key-not-a-secret");
      expect(result.output).not.toContain("Exit code:");
    }
  });

  test("grep --include over a quoted pattern that names a secret refuses (P4-o)", async () => {
    for (const approved of [true, false]) {
      const result = await askTool.run(
        { command: "grep -r --include='leak*' token ." },
        projectCtx(workspace),
        approved,
      );
      expect(result.ok).toBe(false);
      expect(result.output).toContain("names a file of secrets");
    }
  });

  test("an everyday quoted pattern that names no secret still runs", async () => {
    mkdirSync(join(workspace, "src"), { recursive: true });
    writeFileSync(join(workspace, "src", "a.ts"), "export const a = 1;\n");
    const result = await askTool.run(
      { command: "find src -name '*.ts' -exec cat {} +" },
      projectCtx(workspace),
      false,
    );
    expect(result.ok).toBe(true);
    expect(result.output).toContain("export const a = 1;");
  });

  test("a variable built by the command is read as its literal (P4-p)", async () => {
    for (const approved of [true, false]) {
      const result = await askTool.run(
        { command: "X=leak && cat $X.*" },
        projectCtx(workspace),
        approved,
      );
      expect(result.ok).toBe(false);
      expect(result.output).toContain("names a file of secrets");
      expect(result.output).toContain("daemon.json");
      expect(result.output).not.toContain("test-key-not-a-secret");
    }
  });

  test("a variable whose value names nothing runs, and a list-only program keeps its verdict", async () => {
    writeFileSync(join(workspace, "1"), "harmless\n");
    const ran = await askTool.run({ command: "X=1 && cat $X" }, projectCtx(workspace), true);
    expect(ran.ok).toBe(true);
    expect(ran.output).toContain("harmless");
    const listed = await askTool.run({ command: "X=leak && ls $X.*" }, projectCtx(workspace), true);
    expect(listed.ok).toBe(true);
  });

  test("a word whose variable is unknown asks when the program reads, and lifts approved", async () => {
    const unapproved = await askTool.run({ command: "cat $UNKNOWN/*.json" }, projectCtx(workspace), false);
    expect(unapproved.ok).toBe(false);
    expect(unapproved.output).toContain("could not be read");
    const approved = await askTool.run({ command: "cat $UNKNOWN/*.json" }, projectCtx(workspace), true);
    expect(approved.output).not.toContain("names a file of secrets");
  });
});

// -------------------------------------------------------------------------
// Fix round 4, part C, at run time.
// -------------------------------------------------------------------------

describe("P4-w and P4-x at run time", () => {
  function projectCtx(folder: string): AgentToolContext {
    return { ...makeCtx(), cwd: folder };
  }

  test("a variable in the pattern of find is substituted before the gate", async () => {
    for (const approved of [true, false]) {
      for (const command of [
        'P=leak* && find . -name "$P" -exec cat {} +',
        "P=leak* && find . -name $P -exec cat {} +",
        "P=leak && find . -name '$P*' -exec cat {} +",
      ]) {
        const result = await askTool.run({ command }, projectCtx(workspace), approved);
        expect(result.ok).toBe(false);
        expect(result.output).toContain("names a file of secrets");
        expect(result.output).not.toContain("test-key-not-a-secret");
        expect(result.output).not.toContain("Exit code:");
      }
    }
  });

  test("a pattern variable that names nothing still runs", async () => {
    mkdirSync(join(workspace, "src"), { recursive: true });
    writeFileSync(join(workspace, "src", "a.ts"), "export const a = 1;\n");
    const result = await askTool.run(
      { command: 'P=a.ts && find src -name "$P" -exec cat {} +' },
      projectCtx(workspace),
      false,
    );
    expect(result.ok).toBe(true);
    expect(result.output).toContain("export const a = 1;");
  });

  test("an assignment whose value holds a substitution counts as unknown", async () => {
    const unapproved = await askTool.run(
      { command: "X=$(pwd) && cat $X/leak.*" },
      projectCtx(workspace),
      false,
    );
    expect(unapproved.ok).toBe(false);
    expect(unapproved.output).toContain("could not be read");
    const braces = await askTool.run(
      { command: "X=$(pwd) && cat ${X}/leak.*" },
      projectCtx(workspace),
      false,
    );
    expect(braces.ok).toBe(false);
    expect(braces.output).toContain("could not be read");
  });
});
