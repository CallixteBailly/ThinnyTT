import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSearchTools } from "../src/thinny-agent/tools/search";
import type { AgentTool, AgentToolContext } from "../src/thinny-agent/types";

// Every case of the brief lives under one folder made by mkdtempSync. The
// home of the context is that folder too: the test reads nothing of the real
// home.
const root = mkdtempSync(join(tmpdir(), "thinny-tools-search-"));
const home = realpathSync(root);
mkdirSync(join(root, "project"));
const workspace = realpathSync(join(root, "project"));

mkdirSync(join(workspace, "src", "deep"), { recursive: true });
mkdirSync(join(workspace, "node_modules", "pkg"), { recursive: true });
mkdirSync(join(workspace, "noread"), { recursive: true });
mkdirSync(join(workspace, "--glob=**"), { recursive: true });
writeFileSync(join(workspace, "src", "a.ts"), "export const alpha = 1;\nconst beta = 2;\n");
writeFileSync(join(workspace, "src", "deep", "b.ts"), "alphaBeta\nconst gamma = 3;\n");
writeFileSync(join(workspace, "node_modules", "pkg", "c.ts"), "alpha in node_modules\n");
writeFileSync(join(workspace, ".env"), "SECRET=1\nTOKEN=env-secret\n");
writeFileSync(join(workspace, "script.js"), "const js = 1;\n");
writeFileSync(join(workspace, "notes.md"), "TOKEN=public\n");
writeFileSync(join(workspace, "credentials.json"), "TOKEN=shhh\n");
// The files of credentials of the tools, in the home of the test: the fake list the tools of
// search are given in the fix round, beside the fixtures that prove the refusal.
mkdirSync(join(home, ".zcode", "v2"), { recursive: true });
mkdirSync(join(home, ".claude"), { recursive: true });
const zcodeConfig = join(home, ".zcode", "v2", "config.json");
const claudeSettings = join(home, ".claude", "settings.json");
// The key of the fixture, built from pieces at run time: it is not a secret.
const fixtureKey = ["test", "-", "key", "-", "not", "-", "a", "-", "secret"].join("");
writeFileSync(zcodeConfig, JSON.stringify({ apiKey: fixtureKey }));
writeFileSync(claudeSettings, JSON.stringify({ env: { ANTHROPIC_API_KEY: fixtureKey } }));
// Ruling P4-e, rule 5: a link of the project is judged on the file it points to.
symlinkSync(zcodeConfig, join(workspace, "leak.json"));
writeFileSync(join(home, "ordinary.txt"), "ordinary outside\n");
symlinkSync(join(home, "ordinary.txt"), join(workspace, "plain-link.txt"));
// One of the names of files of secrets the review of plan 2 found open: the search tools skip
// it like the others, whatever the mode of the run.
writeFileSync(join(workspace, "service-account.json"), "TOKEN=service-shhh\n");
writeFileSync(join(workspace, ".hidden.txt"), "TOKEN in the dark\n");
writeFileSync(join(workspace, "--glob=**", "keep.md"), "keep\n");
writeFileSync(join(workspace, "noread", "match.txt"), "TOKEN readable\n");
writeFileSync(join(workspace, "noread", "unreadable.dat"), "TOKEN hidden\n");
chmodSync(join(workspace, "noread", "unreadable.dat"), 0o000);
writeFileSync(join(home, "outside.txt"), "alpha out\n");
// A file of secrets outside the project: the deny must come before the ask.
mkdirSync(join(home, ".ssh"));
writeFileSync(join(home, ".ssh", "id_rsa"), "PRIVATE KEY MATERIAL\n");

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

// The lines of a result of grep: path:line:text.
function matchLines(output: string): string[] {
  return output.split("\n").filter((line) => /:\d+:/.test(line));
}

function makeCtx(): AgentToolContext {
  return {
    cwd: workspace,
    signal: new AbortController().signal,
    readFiles: new Set<string>(),
    home,
  };
}

// The same cases run with the rg of the machine, with an explicit rgPath,
// and without rg at all, with the walk in JavaScript. The two modes of ripgrep are pushed only
// when a ripgrep answers on the PATH: the tools choose their engine by the same lookup, and a
// machine without ripgrep would else assert the behaviour of ripgrep on the walk.
const rgBinary = Bun.which("rg");
const modes: Array<{ label: string; options: { rgPath?: string | null } }> = [
  { label: "grep and glob with rgPath null, the walk in JavaScript", options: { rgPath: null } },
];
if (rgBinary !== null) {
  modes.unshift({ label: "grep and glob with the rg of the machine", options: {} });
  modes.push({ label: "grep and glob with an explicit rgPath", options: { rgPath: rgBinary } });
}

// The runner of the suite (scripts/test-daemon.ts) names the ripgrep it exposes in its false
// home. When it declares one, the lookup of the tools must find it: else its modes of ripgrep
// would silently run the walk in JavaScript under the runner of the project.
const declaredRg = process.env.THINNY_TEST_RG;
if (declaredRg !== undefined) {
  test("the ripgrep the runner of the suite exposes answers on the PATH", () => {
    expect(Bun.which("rg")).toBe(declaredRg);
  });
}

for (const mode of modes) {
  describe(mode.label, () => {
    const tools = createSearchTools(mode.options);
    // True when the engine is ripgrep, whatever way its path was given.
    const usesRg = mode.options.rgPath !== null;

    function toolNamed(name: string): AgentTool {
      const found = tools.find((t) => t.name === name);
      if (found === undefined) throw new Error(`missing tool: ${name}`);
      return found;
    }

    test("grep finds the two lines of the project and nothing of node_modules", async () => {
      const t = toolNamed("grep");
      const decision = t.decide({ pattern: "alpha" }, makeCtx());
      expect(decision.decision).toBe("run");
      const result = await t.run({ pattern: "alpha" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toContain("src/a.ts:1:export const alpha = 1;");
      expect(result.output).toContain("src/deep/b.ts:1:alphaBeta");
      expect(result.output).not.toContain("node_modules");
      expect(matchLines(result.output).length).toBe(2);
    });

    test("grep honours the glob of file names", async () => {
      const t = toolNamed("grep");
      const result = await t.run({ pattern: "alpha", glob: "b.ts" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toContain("src/deep/b.ts:1:alphaBeta");
      expect(result.output).not.toContain("src/a.ts");
      expect(matchLines(result.output).length).toBe(1);
    });

    test("grep says when nothing matches", async () => {
      const t = toolNamed("grep");
      const result = await t.run({ pattern: "zzz" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toMatch(/no match/i);
    });

    test("grep refuses a pattern that is not a valid expression", async () => {
      const t = toolNamed("grep");
      const result = await t.run({ pattern: "(" }, makeCtx());
      expect(result.ok).toBe(false);
      expect(result.output).toMatch(/not valid/i);
    });

    test("grep cuts the lines to max_results and says more were cut", async () => {
      const t = toolNamed("grep");
      const result = await t.run({ pattern: "const", max_results: 1 }, makeCtx());
      expect(result.ok).toBe(true);
      expect(matchLines(result.output).length).toBe(1);
      expect(result.output).toMatch(/were cut/);
    });

    test("a path outside the project asks, and run refuses it unapproved", async () => {
      const t = toolNamed("grep");
      const decision = t.decide({ pattern: "alpha", path: ".." }, makeCtx());
      expect(decision.decision).toBe("ask");
      const refused = await t.run({ pattern: "alpha", path: "../outside.txt" }, makeCtx(), false);
      expect(refused.ok).toBe(false);
      const approved = await t.run({ pattern: "alpha", path: "../outside.txt" }, makeCtx(), true);
      expect(approved.ok).toBe(true);
      expect(approved.output).toContain("outside.txt:1:alpha out");
    });

    test("a file of secrets is denied before the question of the outside", async () => {
      const t = toolNamed("grep");
      const decision = t.decide({ pattern: "x", path: ".env" }, makeCtx());
      expect(decision.decision).toBe("deny");
      expect(decision.reason).toMatch(/secret/i);
      const result = await t.run({ pattern: "x", path: ".env" }, makeCtx(), true);
      expect(result.ok).toBe(false);
      expect(result.output).toMatch(/secret/i);
    });

    test("a file of secrets outside the project is denied, not asked", async () => {
      const t = toolNamed("grep");
      const decision = t.decide({ pattern: "x", path: "~/.ssh/id_rsa" }, makeCtx());
      expect(decision.decision).toBe("deny");
      expect(decision.reason).toMatch(/secret/i);
      const result = await t.run({ pattern: "x", path: "~/.ssh/id_rsa" }, makeCtx(), true);
      expect(result.ok).toBe(false);
      expect(result.output).toMatch(/secret/i);
    });

    // The list the adapters answer, handed to the tools of search: a file of credentials is
    // denied before the question of the outside, whatever the mode of the run.
    const wiredTools = createSearchTools({ ...mode.options, credentialFiles: [zcodeConfig, claudeSettings] });
    function wiredToolNamed(name: string): AgentTool {
      const found = wiredTools.find((t) => t.name === name);
      if (found === undefined) throw new Error(`missing tool: ${name}`);
      return found;
    }

    test("a file of credentials is denied before the question of the outside", () => {
      const grep = wiredToolNamed("grep");
      const decision = grep.decide({ pattern: "apiKey", path: zcodeConfig }, makeCtx());
      expect(decision.decision).toBe("deny");
      expect(decision.reason).toMatch(/credentials/i);
      const settings = grep.decide({ pattern: "apiKey", path: claudeSettings }, makeCtx());
      expect(settings.decision).toBe("deny");
      expect(settings.reason).toMatch(/credentials/i);
      const glob = wiredToolNamed("glob");
      const globDecision = glob.decide({ pattern: "**/*", path: zcodeConfig }, makeCtx());
      expect(globDecision.decision).toBe("deny");
      expect(globDecision.reason).toMatch(/credentials/i);
    });

    test("a grep of a file of credentials refuses even approved, in both modes", async () => {
      const grep = wiredToolNamed("grep");
      const result = await grep.run({ pattern: "apiKey", path: zcodeConfig }, makeCtx(), true);
      expect(result.ok).toBe(false);
      expect(result.output).toMatch(/credentials/i);
      expect(result.output).not.toContain("test-key-not-a-secret");
    });

    test("the same file without the list keeps the ask of the outside, not a denial", () => {
      // The contrast the fix pins: the denial comes from the list, not from the name.
      const bare = toolNamed("grep");
      const decision = bare.decide({ pattern: "apiKey", path: zcodeConfig }, makeCtx());
      expect(decision.decision).toBe("ask");
      expect(decision.reason).toMatch(/outside/i);
    });

    // Ruling P4-e, rule 5: a link of the project is judged on the file it points to.
    test("grep denies a link of the project that points to a file of credentials", async () => {
      const grep = wiredToolNamed("grep");
      const decision = grep.decide({ pattern: "apiKey", path: "leak.json" }, makeCtx());
      expect(decision.decision).toBe("deny");
      expect(decision.reason).toMatch(/credentials/i);
      const result = await grep.run({ pattern: "apiKey", path: "leak.json" }, makeCtx(), true);
      expect(result.ok).toBe(false);
      expect(result.output).not.toContain("test-key-not-a-secret");
    });

    test("a link to an ordinary file is read like the file it points to, approved", async () => {
      const grep = toolNamed("grep");
      const decision = grep.decide({ pattern: "ordinary outside", path: "plain-link.txt" }, makeCtx());
      expect(decision.decision).toBe("ask");
      const result = await grep.run({ pattern: "ordinary outside", path: "plain-link.txt" }, makeCtx(), true);
      expect(result.ok).toBe(true);
      expect(result.output).toContain("ordinary outside");
    });

    if (mode.options.rgPath === null) {
      test("the walk of grep reads a link to an ordinary file and not the file of secrets behind one", async () => {
        const wired = wiredToolNamed("grep");
        const secret = await wired.run({ pattern: "test-key-not-a-secret", path: "." }, makeCtx());
        expect(secret.ok).toBe(true);
        expect(secret.output).not.toContain("leak.json");
        const ordinary = await wired.run({ pattern: "ordinary outside", path: "." }, makeCtx());
        expect(ordinary.ok).toBe(true);
        expect(ordinary.output).toContain("plain-link.txt");
      });

      test("the walk of glob lists a link to an ordinary file and not one to a file of secrets", async () => {
        const wired = wiredToolNamed("glob");
        const result = await wired.run({ pattern: "**/*" }, makeCtx());
        expect(result.ok).toBe(true);
        expect(result.output).toContain("plain-link.txt");
        expect(result.output).not.toContain("leak.json");
      });
    }

    test("a file of secrets gives no line of grep and is not listed by glob", async () => {
      const grep = toolNamed("grep");
      const result = await grep.run({ pattern: "TOKEN" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toContain("notes.md:1:TOKEN=public");
      expect(result.output).toContain("noread/match.txt:1:TOKEN readable");
      expect(result.output).not.toContain("credentials.json");
      expect(result.output).not.toContain("service-account.json");
      expect(result.output).not.toContain(".env");
      expect(result.output).not.toContain("hidden.txt");
      expect(result.output).not.toContain("TOKEN hidden");
      expect(matchLines(result.output).length).toBe(2);
      // An unreadable file ends ripgrep with an error: the matches stay, the
      // error is named. The walk skips the file without a word.
      if (usesRg) {
        expect(result.output).toMatch(/ended with an error/);
      }
      const globResult = await toolNamed("glob").run({ pattern: "**/*" }, makeCtx());
      expect(globResult.ok).toBe(true);
      expect(globResult.output).not.toContain("credentials.json");
      expect(globResult.output).not.toContain("service-account.json");
      expect(globResult.output).not.toContain(".env");
      expect(globResult.output).toContain("notes.md");
    });

    test("glob reaches ripgrep a path that looks like a flag", async () => {
      const t = toolNamed("glob");
      const result = await t.run({ pattern: "**/*.ts", path: "--glob=**" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toMatch(/no match/i);
      expect(result.output).not.toContain("node_modules");
    });

    test("glob understands a group of braces", async () => {
      const t = toolNamed("glob");
      const result = await t.run({ pattern: "**/*.{ts,js}" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toContain("src/a.ts");
      expect(result.output).toContain("script.js");
      expect(result.output).not.toContain("node_modules");
      expect(result.output.split("\n").filter((line) => line.length > 0).length).toBe(3);
    });

    test("grep searches a single file when the path is one file", async () => {
      const t = toolNamed("grep");
      const result = await t.run({ pattern: "alpha", path: "src/a.ts" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toContain("src/a.ts:1:export const alpha = 1;");
      expect(matchLines(result.output).length).toBe(1);
    });

    test("glob lists the files of the project, not node_modules", async () => {
      const t = toolNamed("glob");
      const decision = t.decide({ pattern: "**/*.ts" }, makeCtx());
      expect(decision.decision).toBe("run");
      const result = await t.run({ pattern: "**/*.ts" }, makeCtx());
      expect(result.ok).toBe(true);
      expect(result.output).toContain("src/a.ts");
      expect(result.output).toContain("src/deep/b.ts");
      expect(result.output).not.toContain("node_modules");
      expect(result.output.split("\n").filter((line) => line.length > 0).length).toBe(2);
    });

    test("a missing pattern names the argument", async () => {
      const t = toolNamed("grep");
      const result = await t.run({}, makeCtx());
      expect(result.ok).toBe(false);
      expect(result.output).toContain("pattern");
    });
  });
}

describe("the walk in JavaScript only", () => {
  const tools = createSearchTools({ rgPath: null });

  function toolNamed(name: string): AgentTool {
    const found = tools.find((t) => t.name === name);
    if (found === undefined) throw new Error(`missing tool: ${name}`);
    return found;
  }

  test("the walk skips a hidden entry", async () => {
    const result = await toolNamed("grep").run({ pattern: "in the dark" }, makeCtx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain("(no match)");
  });

  test("the walk skips a file of secrets", async () => {
    const result = await toolNamed("grep").run({ pattern: "shhh" }, makeCtx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain("(no match)");
  });

  test("the walk does not list a hidden entry", async () => {
    const result = await toolNamed("glob").run({ pattern: "**/*" }, makeCtx());
    expect(result.ok).toBe(true);
    expect(result.output).not.toContain("hidden.txt");
    expect(result.output).not.toContain("credentials.json");
  });
});
