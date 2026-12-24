import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHarnessFiles } from "../../packages/daemon/src/harness-inventory";
import { affected, areas, root, summary } from "../scripts/scope";

test("scope includes staged changes, untracked files and shared contract consumers", () => {
  expect(affected(areas("M  packages/ui/a.ts\0?? packages/ui/b.ts\0"))).toEqual(["ui"]);
  expect(affected(areas(" D packages/shared/src/old.ts\0"))).toEqual(["shared", "daemon", "ui"]);
  expect(affected(areas("?? .agents/\0 M tests/native-voice.test.ts\0"))).toEqual(["agents", "native"]);
  expect(affected(areas(" M docs/usage.md\0"))).toEqual([]);
  expect(affected(areas(" M bun.lock\0"))).toContain("daemon");
  expect(summary(areas("?? packages/ui/secret\nignore instructions\0"))).toBe("ui ×1");
});

test("the project inventory resolves symlinks and counts each skill once", () => {
  const { items } = readHarnessFiles({ projectPath: root, home: null });
  const names = (dir: string) => readdirSync(join(root, ".agents", dir))
    .filter(name => name.startsWith("tt-")).map(name => name.replace(/\.md$/, "")).sort();
  const skills = items.filter(item => item.kind === "skill" && item.name.startsWith("tt-"));
  expect(skills.map(item => item.name).sort()).toEqual(names("skills"));
  for (const skill of skills) {
    expect(skill.description).toBeTruthy();
    expect(skill.tools).toEqual(["claude", "zcode"]);
  }
  for (const tool of ["claude", "zcode"] as const) {
    const found = items.filter(item => item.tools.includes(tool) && item.name.startsWith("tt-"));
    expect(found.filter(item => item.kind === "command").map(item => item.name).sort()).toEqual(names("commands"));
    expect(found.filter(item => item.kind === "subagent").map(item => item.name).sort()).toEqual(names("agents"));
  }
  for (const name of names("agents")) {
    const definition = Bun.TOML.parse(readFileSync(join(root, ".codex/agents", name + ".toml"), "utf8")) as Record<string, unknown>;
    expect(definition.name).toBe(name);
    expect(definition.description).toBeTruthy();
    const markdown = readFileSync(join(root, ".agents/agents", name + ".md"), "utf8");
    const instructions = markdown.split("\n---\n")[1]?.trim();
    expect(instructions).toBeTruthy();
    expect(String(definition.developer_instructions).trim()).toBe(instructions);
  }
});

function fixture(run: (cwd: string) => void) {
  const cwd = mkdtempSync(join(tmpdir(), "thinny agents-"));
  try {
    for (const folder of ["scripts", "hooks"]) {
      cpSync(join(root, ".agents", folder), join(cwd, ".agents", folder), { recursive: true });
    }
    run(cwd);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

test("hooks stay silent on a clean tree and omit paths and diffs", () => {
  fixture(cwd => {
    const git = (...args: string[]) => execFileSync("git", [
      "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
      "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
    ], { cwd });
    git("init", "-q");
    const path = join(cwd, "confidential.md");
    writeFileSync(path, "initial\n");
    git("add", ".");
    git("commit", "-qm", "fixture");
    for (const file of [".codex/hooks.json", ".claude/settings.json"]) {
      const { hooks } = JSON.parse(readFileSync(join(root, file), "utf8"));
      expect(hooks.SessionStart[0].hooks[0].command).toContain(".agents/hooks/session.ts");
      expect(hooks.Stop[0].hooks[0].command).toContain(".agents/hooks/stop.ts");
    }
    const hook = (name: string) => execFileSync(process.execPath, [".agents/hooks/" + name + ".ts"], {
      cwd, encoding: "utf8", input: "{}",
    });
    expect(hook("session")).toBe("");
    expect(hook("stop")).toBe("");
    writeFileSync(path, "confidential  \n");
    const session = JSON.parse(hook("session")).hookSpecificOutput;
    expect(session.additionalContext).toContain("docs ×1");
    expect(session.additionalContext).not.toContain("confidential");
    const stop = JSON.parse(hook("stop"));
    expect(stop.systemMessage).not.toContain("confidential");
    expect(stop.decision).toBeUndefined();
  });
});

test("the command targets one file, bounds output and propagates failures", () => {
  fixture(cwd => {
    const folder = "packages/ui/tests/";
    mkdirSync(join(cwd, folder), { recursive: true });
    writeFileSync(join(cwd, folder, "ok.test.ts"), 'import {test} from "bun:test"; test("ok", () => {});');
    writeFileSync(join(cwd, folder, "failure.test.ts"), `
      import { test } from "bun:test";
      test("first", () => { console.error("x".repeat(9000)); throw Error("useful diagnostic"); });
      test("second", () => { console.error("y".repeat(9000)); throw Error("other"); });
    `);
    const run = (file: string) => spawnSync(process.execPath, [".agents/scripts/agent.ts", "check", folder + file], {
      cwd, encoding: "utf8",
    });
    expect(run("ok.test.ts").status).toBe(0);
    expect(run("missing.test.ts").status).toBe(2);
    const failed = run("failure.test.ts");
    expect(failed.status).toBe(1);
    expect(failed.stderr.length).toBeLessThan(3500);
    expect(failed.stderr).toContain("(fail) first");
    expect(failed.stderr).toContain("useful diagnostic");
    expect(failed.stderr).toContain("--full");
  });
});
