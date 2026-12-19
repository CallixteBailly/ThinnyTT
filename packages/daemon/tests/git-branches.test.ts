import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGitBranches, readGitChangelog } from "../src/git";

/** Git in a folder of the test: a fixed program and its arguments, nothing held in a variable. */
async function git(cwd: string, ...args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
  const proc = Bun.spawn(
    ["git", "-c", "user.name=Thinny Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { ok: code === 0, out: out.trim(), err: err.trim() };
}

async function commit(repo: string, file: string, message: string): Promise<void> {
  mkdirSync(join(repo, file, ".."), { recursive: true });
  writeFileSync(join(repo, file), `${message}\n`);
  const added = await git(repo, "add", "-A");
  if (!added.ok) throw new Error(added.err);
  const done = await git(repo, "commit", "-m", message);
  if (!done.ok) throw new Error(done.err);
}

/** A repository with three branches, a bare remote beside it, and one commit not pushed. */
async function makeRepo(): Promise<{ dir: string; repo: string }> {
  const dir = mkdtempSync(join(tmpdir(), "thinny-git-"));
  const repo = join(dir, "repo");
  const origin = join(dir, "origin.git");
  mkdirSync(repo);
  await git(repo, "init", "--initial-branch=main", repo);
  await git(repo, "init", "--bare", "--initial-branch=main", origin);
  await commit(repo, "README.md", "chore: first commit");
  await git(repo, "switch", "-c", "feat/x");
  await commit(repo, "src/tab.ts", "feat: add a tab");
  await commit(repo, "src/leak.ts", "fix(ui): stop the leak");
  await git(repo, "remote", "add", "origin", origin);
  await git(repo, "push", "-u", "origin", "main");
  await git(repo, "push", "-u", "origin", "feat/x");
  await commit(repo, "docs/notes.md", "docs: explain");
  // A local branch production already holds, which follows no remote.
  await git(repo, "branch", "old", "main");
  return { dir, repo };
}

describe("what git says of a repository, for the changelog and the branches", () => {
  let fixture: { dir: string; repo: string } | null = null;
  beforeAll(async () => {
    fixture = await makeRepo();
  });
  afterAll(() => {
    if (fixture) rmSync(fixture.dir, { recursive: true, force: true });
  });

  test("finds the production by itself: origin/main, the reference fixed by hand when it exists", async () => {
    expect((await readGitChangelog(fixture!.repo, null))?.production).toMatchObject({ ref: "origin/main", source: "main" });
    expect((await readGitChangelog(fixture!.repo, "feat/x"))?.production).toMatchObject({ ref: "feat/x", source: "setting" });
    expect((await readGitChangelog(fixture!.repo, "no-such-branch"))?.production).toMatchObject({ ref: "origin/main" });
  });

  test("reads the changelog: the types, what is left to ship, what is not pushed", async () => {
    const changelog = await readGitChangelog(fixture!.repo, null);
    expect(changelog?.branch).toBe("feat/x");
    expect(changelog?.total).toBe(4);
    expect(changelog?.toShip).toBe(3);
    expect(changelog?.behind).toBe(0);
    expect(changelog?.unpushed).toBe(1);
    expect(changelog?.commits.map((entry) => [entry.type, entry.scope, entry.subject, entry.unpushed, entry.toShip])).toEqual([
      ["docs", null, "explain", true, true],
      ["fix", "ui", "stop the leak", false, true],
      ["feat", null, "add a tab", false, true],
      ["chore", null, "first commit", false, false],
    ]);
    expect(changelog?.diff?.files).toBeGreaterThan(0);
  });

  test("reads the branches with the remote they follow and their distance; the production one is never merged", async () => {
    const branches = await readGitBranches(fixture!.repo, null, null);
    expect(branches?.isRepo).toBe(true);
    expect(branches?.current).toBe("feat/x");
    expect(branches?.local.map((branch) => [branch.name, branch.upstream, branch.ahead, branch.isProduction, branch.merged])).toEqual([
      ["feat/x", "origin/feat/x", 1, false, false],
      ["main", "origin/main", 0, true, false],
      ["old", null, null, false, true],
    ]);
    expect(branches?.remote.map((branch) => branch.name).sort()).toEqual(["origin/feat/x", "origin/main"]);
    expect(branches?.production.source).toBe("main");
    expect(branches?.merged).toEqual(["old"]);
    expect(branches?.pullRequestUrl).toBeNull();
    expect(branches?.remoteUrl).toContain("origin.git");
    expect(branches?.inService).toBeNull();
  });

  test("counts the commits since the one a build was made of", async () => {
    const log = await readGitChangelog(fixture!.repo, "origin/main");
    expect((await readGitBranches(fixture!.repo, null, log?.head?.hash ?? ""))?.inService?.commitsSince).toBe(0);
    expect((await readGitBranches(fixture!.repo, null, log?.commits.at(-1)?.hash ?? ""))?.inService?.commitsSince).toBe(3);
  });

  test("counts what is left to ship and what production holds ahead, null without a reference", async () => {
    const branches = await readGitBranches(fixture!.repo, null, null);
    expect(branches?.toShip).toBe(3);
    expect(branches?.behind).toBe(0);
    // The reference fixed to the branch the folder sits on: nothing to ship, nothing behind.
    const dir = mkdtempSync(join(tmpdir(), "thinny-git-ship-"));
    const repo = join(dir, "repo");
    mkdirSync(repo);
    await git(repo, "init", "--initial-branch=main", repo);
    await commit(repo, "README.md", "chore: first commit");
    expect(await readGitBranches(repo, "main", null)).toMatchObject({ toShip: 0, behind: 0 });
    rmSync(dir, { recursive: true, force: true });
    // Without a reference of production at all: both figures are null.
    const alone = mkdtempSync(join(tmpdir(), "thinny-git-noref-"));
    const trunk = join(alone, "repo");
    mkdirSync(trunk);
    await git(trunk, "init", "--initial-branch=trunk", trunk);
    await commit(trunk, "README.md", "chore: first commit");
    expect(await readGitBranches(trunk, null, null)).toMatchObject({ toShip: null, behind: null });
    rmSync(alone, { recursive: true, force: true });
  });

  test("marks a branch as merged only when git would delete it: held by production and by HEAD, not by production alone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-git-merged-"));
    const repo = join(dir, "repo");
    const origin = join(dir, "origin.git");
    mkdirSync(repo);
    await git(repo, "init", "--initial-branch=main", repo);
    await git(repo, "init", "--bare", "--initial-branch=main", origin);
    await commit(repo, "README.md", "chore: first commit");
    await git(repo, "switch", "-c", "feat/x");
    await commit(repo, "src/tab.ts", "feat: add a tab");
    await git(repo, "remote", "add", "origin", origin);
    await git(repo, "push", "-q", "origin", "main");
    await git(repo, "push", "-q", "origin", "feat/x");
    await commit(repo, "docs/notes.md", "docs: explain");
    // A branch production and HEAD hold: `git branch -d` would take it.
    await git(repo, "branch", "kept", "main");
    // main moves forward, and the remote follows it.
    await git(repo, "switch", "main");
    await commit(repo, "src/next.ts", "feat: next on main");
    await git(repo, "push", "-q", "origin", "main");
    await git(repo, "switch", "feat/x");
    // A branch production holds alone: HEAD does not hold it, `git branch -d` would refuse it.
    await git(repo, "branch", "side", "main");
    const branches = await readGitBranches(repo, null, null);
    expect(branches?.local.find((branch) => branch.name === "kept")?.merged).toBe(true);
    expect(branches?.local.find((branch) => branch.name === "side")?.merged).toBe(false);
    expect(branches?.merged).toEqual(["kept"]);
    rmSync(dir, { recursive: true, force: true });
  });

  test("says null for a folder that is not a repository, and for a folder that is gone", async () => {
    const plain = mkdtempSync(join(tmpdir(), "thinny-no-git-"));
    expect(await readGitChangelog(plain, null)).toBeNull();
    expect(await readGitBranches(plain, null, null)).toBeNull();
    const gone = join(plain, "no-such-folder");
    expect(await readGitChangelog(gone, null)).toBeNull();
    expect(await readGitBranches(gone, null, null)).toBeNull();
    rmSync(plain, { recursive: true, force: true });
  });

  test("marks a branch whose remote the forge took back the way git would delete it: by HEAD when it holds it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-git-gone-"));
    const repo = join(dir, "repo");
    const origin = join(dir, "origin.git");
    mkdirSync(repo);
    await git(repo, "init", "--initial-branch=main", repo);
    await git(repo, "init", "--bare", "--initial-branch=main", origin);
    await commit(repo, "README.md", "chore: first commit");
    await git(repo, "switch", "-c", "feat/x");
    await commit(repo, "src/tab.ts", "feat: add a tab");
    await git(repo, "remote", "add", "origin", origin);
    await git(repo, "push", "-q", "origin", "main");
    await git(repo, "push", "-q", "origin", "feat/x");
    await commit(repo, "docs/notes.md", "docs: explain");
    // A branch at the old tip of main, pushed: HEAD holds it, production too.
    await git(repo, "branch", "keptBranch", "main");
    await git(repo, "push", "-q", "-u", "origin", "keptBranch");
    // main moves forward, and the remote follows it.
    await git(repo, "switch", "main");
    await commit(repo, "src/next.ts", "feat: next on main");
    await git(repo, "push", "-q", "origin", "main");
    await git(repo, "switch", "feat/x");
    // A branch at the moved tip, pushed: production holds it, HEAD does not.
    await git(repo, "branch", "stale", "main");
    await git(repo, "push", "-q", "-u", "origin", "stale");
    // The forge merged and took both remote branches back: the upstreams are gone.
    await git(repo, "push", "-q", "origin", "--delete", "keptBranch", "stale");
    const branches = await readGitBranches(repo, null, null);
    expect(branches?.local.find((branch) => branch.name === "keptBranch")?.merged).toBe(true);
    expect(branches?.local.find((branch) => branch.name === "stale")?.merged).toBe(false);
    expect(branches?.merged).toEqual(["keptBranch"]);
    rmSync(dir, { recursive: true, force: true });
  });

  test("does not mark a branch whose remote exists and does not hold it, even when HEAD holds it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-git-diverge-"));
    const repo = join(dir, "repo");
    const origin = join(dir, "origin.git");
    mkdirSync(repo);
    await git(repo, "init", "--initial-branch=main", repo);
    await git(repo, "init", "--bare", "--initial-branch=main", origin);
    await commit(repo, "README.md", "chore: first commit");
    await git(repo, "remote", "add", "origin", origin);
    await git(repo, "push", "-q", "-u", "origin", "main");
    await git(repo, "switch", "-c", "feat/x");
    await commit(repo, "src/tab.ts", "feat: add a tab");
    // The branch Z follows its remote in step, then carries a commit it has not pushed.
    await git(repo, "switch", "-c", "Z", "feat/x");
    await git(repo, "push", "-q", "-u", "origin", "Z");
    await commit(repo, "src/next.ts", "feat: next on Z");
    // The remote branch moves on too, from the base of Z: it exists, and it does not hold Z.
    await git(repo, "switch", "-c", "temp", "Z~1");
    await commit(repo, "src/other.ts", "feat: other work");
    await git(repo, "push", "-q", "origin", "temp:Z");
    // HEAD holds Z: the production reference is the branch the folder sits on.
    await git(repo, "switch", "-c", "feat/y", "Z");
    await git(repo, "branch", "-D", "temp");
    const branches = await readGitBranches(repo, "feat/y", null);
    const marked = branches?.local.find((branch) => branch.name === "Z");
    expect(marked?.upstream).toBe("origin/Z");
    expect(marked?.merged).toBe(false);
    // feat/x and main follow no remote that holds a commit of their own: git would take them.
    expect(branches?.merged).toEqual(["feat/x", "main"]);
    rmSync(dir, { recursive: true, force: true });
  });

  test("keeps the repository in the changelog when git cannot read it, and says git's words", async () => {
    chmodSync(join(fixture!.repo, ".git", "HEAD"), 0o000);
    try {
      const changelog = await readGitChangelog(fixture!.repo, null);
      expect(changelog?.isRepo).toBe(true);
      expect(changelog?.readError).toMatch(/denied|not a git repository|fatal/i);
    } finally {
      chmodSync(join(fixture!.repo, ".git", "HEAD"), 0o644);
    }
  });

  test("keeps the repository in the branches when git cannot read it, and says git's words", async () => {
    chmodSync(join(fixture!.repo, ".git", "HEAD"), 0o000);
    try {
      const branches = await readGitBranches(fixture!.repo, null, null);
      expect(branches?.isRepo).toBe(true);
      expect(branches?.readError).toMatch(/denied|not a git repository|fatal/i);
    } finally {
      chmodSync(join(fixture!.repo, ".git", "HEAD"), 0o644);
    }
  });

  test("leaves out the branches of a remote other than origin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-git-remotes-"));
    const repo = join(dir, "repo");
    const other = join(dir, "other.git");
    mkdirSync(repo);
    await git(repo, "init", "--initial-branch=main", repo);
    await git(repo, "init", "--bare", "--initial-branch=main", other);
    await commit(repo, "README.md", "chore: first commit");
    await git(repo, "remote", "add", "upstream", other);
    await git(repo, "push", "-u", "upstream", "main");
    const branches = await readGitBranches(repo, null, null);
    expect(branches?.local.map((branch) => branch.name)).toEqual(["main"]);
    expect(branches?.remote).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  test("does not count a commit without a subject in what is left over", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-git-empty-"));
    const repo = join(dir, "repo");
    mkdirSync(repo);
    await git(repo, "init", "--initial-branch=main", repo);
    await commit(repo, "README.md", "chore: first commit");
    writeFileSync(join(repo, "x.txt"), "x\n");
    const added = await git(repo, "add", "-A");
    if (!added.ok) throw new Error(added.err);
    const empty = await git(repo, "commit", "--allow-empty-message", "-m", "");
    if (!empty.ok) throw new Error(empty.err);
    const changelog = await readGitChangelog(repo, null);
    expect(changelog?.commits.length).toBe(1);
    expect(changelog?.total).toBe(1);
    rmSync(dir, { recursive: true, force: true });
  });
});
