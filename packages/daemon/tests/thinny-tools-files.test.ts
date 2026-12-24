import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveInWorkspace } from "../src/thinny-agent/paths";
import { createFileTools } from "../src/thinny-agent/tools/files";
import type { AgentToolContext } from "../src/thinny-agent/types";

// Every case of the brief lives under one folder made by mkdtempSync. The
// home of the context is that folder too: the test reads and writes nothing
// of the real home.
const root = mkdtempSync(join(tmpdir(), "thinny-tools-files-"));
const home = realpathSync(root);
mkdirSync(join(root, "project"));
const workspace = realpathSync(join(root, "project"));
const aPath = join(workspace, "src", "a.ts");
const newFilePath = join(workspace, "new", "dir.ts");

mkdirSync(join(workspace, "src"));
writeFileSync(aPath, "line1\nline2\nline3\n");
writeFileSync(join(workspace, ".env"), "SECRET=1\n");
writeFileSync(join(home, "outside.txt"), "out\n");
writeFileSync(join(home, "editable.txt"), "alpha beta\n");
mkdirSync(join(home, ".ssh"));
writeFileSync(join(home, ".ssh", "id_rsa"), "PRIVATE KEY MATERIAL\n");
// Ruling P4-e, rule 5: a link of the project is judged on the file it points to.
mkdirSync(join(home, ".zcode", "v2"), { recursive: true });
writeFileSync(join(home, ".zcode", "v2", "config.json"), "zcode-token=test-key-not-a-secret\n");
symlinkSync(join(home, ".zcode", "v2", "config.json"), join(workspace, "leak.json"));
symlinkSync(join(home, "editable.txt"), join(workspace, "plain-link.txt"));
mkdirSync(join(home, "outside-dir"));
writeFileSync(join(home, "outside-dir", "found.txt"), "found\n");
symlinkSync(join(home, "outside-dir"), join(workspace, "link"));
mkdirSync(join(workspace, "node_modules"));
writeFileSync(join(workspace, "node_modules", "x.js"), "module\n");
mkdirSync(join(workspace, "a", "b", "c", "d"), { recursive: true });
writeFileSync(join(workspace, "a", "b", "c", "d", "e.ts"), "deep\n");
// A binary file: a NUL byte inside the first 8 KiB.
writeFileSync(join(workspace, "blob.bin"), Buffer.from([0x41, 0x00, 0x42, 0x43]));
// A file over the byte limit of reads: 3000 lines of 100 characters.
mkdirSync(join(workspace, "big"));
writeFileSync(join(workspace, "big", "log.txt"), `${"x".repeat(99)}\n`.repeat(3000));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

// The file the edit cases work on goes back to its three lines before each.
beforeEach(() => {
  writeFileSync(aPath, "line1\nline2\nline3\n");
});

const tools = createFileTools();
// The tools with the list the adapters of the tools answer: the files of credentials of Claude
// Code, written in the home of the test. The settings file of the home counts too: its env
// block may carry a key.
writeFileSync(join(home, ".claude.json"), "{}");
mkdirSync(join(home, ".claude"));
writeFileSync(join(home, ".claude", "settings.json"), "{}");
const wiredTools = createFileTools({
  credentialFiles: [
    join(home, ".claude.json"),
    join(home, ".claude", "settings.json"),
    join(home, ".zcode", "v2", "config.json"),
  ],
});
function wiredToolNamed(name: string) {
  const found = wiredTools.find((t) => t.name === name);
  if (found === undefined) throw new Error(`missing tool: ${name}`);
  return found;
}

function toolNamed(name: string) {
  const found = tools.find((t) => t.name === name);
  if (found === undefined) throw new Error(`missing tool: ${name}`);
  return found;
}

function makeCtx(readFiles?: Set<string>): AgentToolContext {
  return {
    cwd: workspace,
    signal: new AbortController().signal,
    readFiles: readFiles ?? new Set<string>(),
    home,
  };
}

describe("resolveInWorkspace", () => {
  test("a path of the project resolves inside", () => {
    expect(resolveInWorkspace(workspace, "src/a.ts", home)).toEqual({
      absolute: join(workspace, "src/a.ts"),
      inside: true,
    });
  });

  test("a path that leaves the project is outside", () => {
    const resolved = resolveInWorkspace(workspace, "../outside.txt", home);
    expect(resolved.inside).toBe(false);
    expect(resolved.absolute).toBe(join(home, "outside.txt"));
  });

  test("a link that points at a folder outside is outside", () => {
    expect(resolveInWorkspace(workspace, "link/x.txt", home).inside).toBe(false);
  });

  test("a tilde path goes to the home, outside the project", () => {
    expect(resolveInWorkspace(workspace, "~/notes.txt", home)).toEqual({
      absolute: join(home, "notes.txt"),
      inside: false,
    });
  });
});

describe("read_file", () => {
  test("reads the whole file numbered and records it as read", async () => {
    const t = toolNamed("read_file");
    const ctx = makeCtx();
    const decision = t.decide({ path: "src/a.ts" }, ctx);
    expect(decision.decision).toBe("run");
    const result = await t.run({ path: "src/a.ts" }, ctx);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("     1\tline1");
    expect(result.output).toContain("     2\tline2");
    expect(result.output).toContain("     3\tline3");
    expect(result.output).toContain("(lines 1-3 of 3)");
    expect(result.filePaths).toContain(aPath);
    expect(ctx.readFiles.has(aPath)).toBe(true);
  });

  test("honours offset and limit, one line numbered 2", async () => {
    const t = toolNamed("read_file");
    const result = await t.run({ path: "src/a.ts", offset: 2, limit: 1 }, makeCtx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain("     2\tline2");
    expect(result.output).not.toContain("line1");
    expect(result.output).not.toContain("line3");
    expect(result.output).toContain("(lines 2-2 of 3)");
  });

  test("a missing file fails without throwing", async () => {
    const t = toolNamed("read_file");
    const result = await t.run({ path: "nope.txt" }, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/not there|not found/i);
  });

  test("a file of secrets is denied before it runs", () => {
    const t = toolNamed("read_file");
    const decision = t.decide({ path: ".env" }, makeCtx());
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toMatch(/secret/i);
  });

  test("a file outside the project asks", () => {
    const t = toolNamed("read_file");
    const decision = t.decide({ path: "../outside.txt" }, makeCtx());
    expect(decision.decision).toBe("ask");
  });

  test("the file of credentials of another tool is denied only through the list of its adapter", () => {
    // Without the list: a file outside the project, no more.
    const bare = toolNamed("read_file");
    const bareDecision = bare.decide({ path: join(home, ".claude.json") }, makeCtx());
    expect(bareDecision.decision).toBe("ask");
    // With the list: a file of secrets, denied before it runs.
    const wired = wiredToolNamed("read_file");
    const decision = wired.decide({ path: join(home, ".claude.json") }, makeCtx());
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toMatch(/credentials/i);
  });

  test("the settings file of Claude Code in the home is denied through the list of its adapter", () => {
    const wired = wiredToolNamed("read_file");
    const decision = wired.decide({ path: join(home, ".claude", "settings.json") }, makeCtx());
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toMatch(/credentials/i);
    // The same name inside the project stays an ordinary file: it reads on its own.
    mkdirSync(join(workspace, ".claude"), { recursive: true });
    writeFileSync(join(workspace, ".claude", "settings.json"), "{}");
    const inside = wired.decide({ path: ".claude/settings.json" }, makeCtx());
    expect(inside.decision).toBe("run");
  });

  test("a link of the project that points to a file of secrets is denied on the file it points to", async () => {
    // Ruling P4-e, rule 5: the test is made on the real path, so a link made
    // before cannot give a file of secrets to read.
    const wired = wiredToolNamed("read_file");
    const decision = wired.decide({ path: "leak.json" }, makeCtx());
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toMatch(/credentials/i);
    const result = await wired.run({ path: "leak.json" }, makeCtx(), true);
    expect(result.ok).toBe(false);
    expect(result.output).not.toContain("test-key-not-a-secret");
  });

  test("a link of the project that points to an ordinary file asks and reads approved", async () => {
    const t = toolNamed("read_file");
    const decision = t.decide({ path: "plain-link.txt" }, makeCtx());
    expect(decision.decision).toBe("ask");
    const result = await t.run({ path: "plain-link.txt" }, makeCtx(), true);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("alpha beta");
  });

  test("a binary file is refused", async () => {
    const t = toolNamed("read_file");
    const result = await t.run({ path: "blob.bin" }, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/binary/i);
  });

  test("a file over the read limit is cut and says it is long", async () => {
    const t = toolNamed("read_file");
    const result = await t.run({ path: "big/log.txt" }, makeCtx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain("  2000\t");
    expect(result.output).not.toContain("  2001\t");
    expect(result.output).toMatch(/longer/i);
  });

  test("a missing path names the argument", async () => {
    const t = toolNamed("read_file");
    const result = await t.run({}, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toContain("path");
  });

  test("an offset past the head of a large file says what is true", async () => {
    const t = toolNamed("read_file");
    const result = await t.run({ path: "big/log.txt", offset: 2500 }, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toContain("beyond the lines read from a large file");
    expect(result.output).toContain("2000");
  });

  test("run of read_file outside: reads nothing unapproved, reads it approved", async () => {
    const t = toolNamed("read_file");
    const refusedCtx = makeCtx();
    const refused = await t.run({ path: "../outside.txt" }, refusedCtx, false);
    expect(refused.ok).toBe(false);
    expect(refusedCtx.readFiles.size).toBe(0);
    const approvedCtx = makeCtx();
    const approved = await t.run({ path: "../outside.txt" }, approvedCtx, true);
    expect(approved.ok).toBe(true);
    expect(approved.output).toContain("out");
    expect(approvedCtx.readFiles.has(join(home, "outside.txt"))).toBe(true);
  });
});

describe("write_file", () => {
  test("an existing file is denied before a read", () => {
    const t = toolNamed("write_file");
    const decision = t.decide({ path: "src/a.ts", content: "x" }, makeCtx());
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toMatch(/read/i);
  });

  test("after a read it runs and the file holds the content", async () => {
    const t = toolNamed("write_file");
    const ctx = makeCtx();
    await toolNamed("read_file").run({ path: "src/a.ts" }, ctx);
    const decision = t.decide({ path: "src/a.ts", content: "x" }, ctx);
    expect(decision.decision).toBe("run");
    const result = await t.run({ path: "src/a.ts", content: "x" }, ctx);
    expect(result.ok).toBe(true);
    expect(readFileSync(aPath, "utf8")).toBe("x");
    expect(result.filePaths).toContain(aPath);
    expect(ctx.readFiles.has(aPath)).toBe(true);
  });

  test("a new file runs without a read and makes its folder", async () => {
    const t = toolNamed("write_file");
    const decision = t.decide({ path: "new/dir.ts", content: "hi" }, makeCtx());
    expect(decision.decision).toBe("run");
    const result = await t.run({ path: "new/dir.ts", content: "hi" }, makeCtx());
    expect(result.ok).toBe(true);
    expect(existsSync(newFilePath)).toBe(true);
    expect(readFileSync(newFilePath, "utf8")).toBe("hi");
  });

  test("a write to a new file outside the project asks", () => {
    const t = toolNamed("write_file");
    const decision = t.decide({ path: "../fresh-outside.txt", content: "x" }, makeCtx());
    expect(decision.decision).toBe("ask");
  });

  test("an existing file outside the project that was not read gives the read-first deny", () => {
    const ctx = makeCtx();
    const write = toolNamed("write_file").decide({ path: "../outside.txt", content: "x" }, ctx);
    expect(write.decision).toBe("deny");
    expect(write.reason).toMatch(/read/i);
    const edit = toolNamed("edit_file").decide(
      { path: "../outside.txt", old_string: "out", new_string: "in" },
      ctx,
    );
    expect(edit.decision).toBe("deny");
    expect(edit.reason).toMatch(/read/i);
  });

  test("run of write_file outside: writes nothing unapproved, writes it approved", async () => {
    const target = join(home, "approved-write.txt");
    const args = { path: "../approved-write.txt", content: "x" };
    const refused = await toolNamed("write_file").run(args, makeCtx(), false);
    expect(refused.ok).toBe(false);
    expect(existsSync(target)).toBe(false);
    const written = await toolNamed("write_file").run(args, makeCtx(), true);
    expect(written.ok).toBe(true);
    expect(readFileSync(target, "utf8")).toBe("x");
  });

  test("a content whose UTF-8 size passes the limit is denied although its UTF-16 length does not", async () => {
    const t = toolNamed("write_file");
    const content = "\u{1F600}".repeat(300_000);
    expect(content.length).toBe(600_000);
    expect(Buffer.byteLength(content, "utf8")).toBe(1_200_000);
    const decision = t.decide({ path: "astral.txt", content }, makeCtx());
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toMatch(/bytes/);
    const result = await t.run({ path: "astral.txt", content }, makeCtx());
    expect(result.ok).toBe(false);
    expect(existsSync(join(workspace, "astral.txt"))).toBe(false);
  });

  test("a content over the write limit is denied", () => {
    const t = toolNamed("write_file");
    const decision = t.decide(
      { path: "too-big.txt", content: "x".repeat(1_048_577) },
      makeCtx(),
    );
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toMatch(/limit/i);
  });

  test("a run over the limit refuses without writing", async () => {
    const t = toolNamed("write_file");
    const result = await t.run(
      { path: "too-big.txt", content: "x".repeat(1_048_577) },
      makeCtx(),
    );
    expect(result.ok).toBe(false);
    expect(existsSync(join(workspace, "too-big.txt"))).toBe(false);
  });

  test("a write through the link that leaves the project asks", () => {
    const t = toolNamed("write_file");
    const decision = t.decide({ path: "link/x.txt", content: "x" }, makeCtx());
    expect(decision.decision).toBe("ask");
  });

  test("the reason of a question names the real destination", () => {
    const t = toolNamed("write_file");
    const decision = t.decide({ path: "link/out-e.txt", content: "x" }, makeCtx());
    expect(decision.decision).toBe("ask");
    expect(decision.reason.startsWith(
      'Asks: "link/out-e.txt" writes outside the project folder: ',
    )).toBe(true);
    expect(decision.reason).toContain(join(home, "outside-dir", "out-e.txt"));
  });

  test("a missing path names the argument", async () => {
    const t = toolNamed("write_file");
    const result = await t.run({ content: "x" }, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toContain("path");
  });

  test("a content that is not a string names the argument", async () => {
    const t = toolNamed("write_file");
    const result = await t.run({ path: "x.txt", content: 42 }, makeCtx());
    expect(result.ok).toBe(false);
    expect(result.output).toContain("content");
  });
});

describe("edit_file", () => {
  test("a text that appears three times is refused as not unique", async () => {
    const t = toolNamed("edit_file");
    const ctx = makeCtx();
    await toolNamed("read_file").run({ path: "src/a.ts" }, ctx);
    const result = await t.run(
      { path: "src/a.ts", old_string: "line", new_string: "two" },
      ctx,
    );
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/not unique/i);
  });

  test("replace_all after a read replaces the three and says 3", async () => {
    const t = toolNamed("edit_file");
    const ctx = makeCtx();
    await toolNamed("read_file").run({ path: "src/a.ts" }, ctx);
    const args = { path: "src/a.ts", old_string: "line", new_string: "two", replace_all: true };
    const decision = t.decide(args, ctx);
    expect(decision.decision).toBe("run");
    const result = await t.run(args, ctx);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("3");
    expect(readFileSync(aPath, "utf8")).toBe("two1\ntwo2\ntwo3\n");
  });

  test("a text that is not in the file fails", async () => {
    const t = toolNamed("edit_file");
    const ctx = makeCtx();
    await toolNamed("read_file").run({ path: "src/a.ts" }, ctx);
    const result = await t.run(
      { path: "src/a.ts", old_string: "absent", new_string: "x" },
      ctx,
    );
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/not found|not in/i);
  });

  test("an empty old_string is denied", () => {
    const t = toolNamed("edit_file");
    const decision = t.decide(
      { path: "src/a.ts", old_string: "", new_string: "x" },
      makeCtx(),
    );
    expect(decision.decision).toBe("deny");
  });

  test("an edit that changes nothing is denied", () => {
    const t = toolNamed("edit_file");
    const decision = t.decide(
      { path: "src/a.ts", old_string: "line1", new_string: "line1" },
      makeCtx(),
    );
    expect(decision.decision).toBe("deny");
  });

  test("an existing file is denied before a read", () => {
    const t = toolNamed("edit_file");
    const decision = t.decide(
      { path: "src/a.ts", old_string: "line", new_string: "two" },
      makeCtx(),
    );
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toMatch(/read/i);
  });

  test("run of edit_file outside on a read file: refused unapproved, written approved", async () => {
    const target = join(home, "editable.txt");
    const args = { path: "../editable.txt", old_string: "alpha", new_string: "gamma" };
    const refused = await toolNamed("edit_file").run(args, makeCtx(), false);
    expect(refused.ok).toBe(false);
    expect(readFileSync(target, "utf8")).toBe("alpha beta\n");
    const ctx = makeCtx();
    const read = await toolNamed("read_file").run({ path: "../editable.txt" }, ctx, true);
    expect(read.ok).toBe(true);
    expect(ctx.readFiles.has(target)).toBe(true);
    const written = await toolNamed("edit_file").run(args, ctx, true);
    expect(written.ok).toBe(true);
    expect(readFileSync(target, "utf8")).toBe("gamma beta\n");
  });
});

describe("secrets outside the project", () => {
  test("decide denies the three tools and run refuses even with approval", async () => {
    const keyPath = join(home, ".ssh", "id_rsa");
    const ctx = makeCtx();
    const read = toolNamed("read_file");
    const write = toolNamed("write_file");
    const edit = toolNamed("edit_file");
    const readDecision = read.decide({ path: "~/.ssh/id_rsa" }, ctx);
    expect(readDecision.decision).toBe("deny");
    expect(readDecision.reason).toMatch(/secret/i);
    const writeDecision = write.decide({ path: "~/.ssh/id_rsa", content: "x" }, ctx);
    expect(writeDecision.decision).toBe("deny");
    expect(writeDecision.reason).toMatch(/secret/i);
    const editDecision = edit.decide(
      { path: "~/.ssh/id_rsa", old_string: "PRIVATE", new_string: "PUBLIC" },
      ctx,
    );
    expect(editDecision.decision).toBe("deny");
    expect(editDecision.reason).toMatch(/secret/i);
    const readResult = await read.run({ path: "~/.ssh/id_rsa" }, ctx, true);
    expect(readResult.ok).toBe(false);
    expect(ctx.readFiles.has(keyPath)).toBe(false);
    const writeResult = await write.run({ path: "~/.ssh/id_rsa", content: "x" }, ctx, true);
    expect(writeResult.ok).toBe(false);
    expect(readFileSync(keyPath, "utf8")).toBe("PRIVATE KEY MATERIAL\n");
    const editResult = await edit.run(
      { path: "~/.ssh/id_rsa", old_string: "PRIVATE", new_string: "PUBLIC" },
      ctx,
      true,
    );
    expect(editResult.ok).toBe(false);
    expect(readFileSync(keyPath, "utf8")).toBe("PRIVATE KEY MATERIAL\n");
  });
});

describe("list_files", () => {
  test("lists three levels, skipping the folders that hold no code", async () => {
    const t = toolNamed("list_files");
    const ctx = makeCtx();
    const decision = t.decide({}, ctx);
    expect(decision.decision).toBe("run");
    const result = await t.run({}, ctx);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("src/a.ts");
    expect(result.output).toContain("src/");
    expect(result.output).toContain("a/b/");
    expect(result.output).not.toContain("node_modules");
    expect(result.output).not.toContain("e.ts");
    expect(result.output).not.toContain("d/");
  });

  test("outside the project: decide asks naming the real folder, run refuses unapproved and lists approved", async () => {
    const t = toolNamed("list_files");
    const decision = t.decide({ path: "../outside-dir" }, makeCtx());
    expect(decision.decision).toBe("ask");
    expect(decision.reason).toContain(join(home, "outside-dir"));
    const refused = await t.run({ path: "../outside-dir" }, makeCtx());
    expect(refused.ok).toBe(false);
    expect(refused.output).toMatch(/not approved/);
    const approved = await t.run({ path: "../outside-dir" }, makeCtx(), true);
    expect(approved.ok).toBe(true);
    expect(approved.output).toContain("found.txt");
  });
});
